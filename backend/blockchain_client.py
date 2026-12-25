"""
Blockchain ledger adapter for AgriTrust.
- Connects to a live Hardhat JSON-RPC node (`HARDHAT_RPC_URL`, default http://127.0.0.1:8545)
  using Web3.py when the deployed contract metadata exists at `blockchain/deployed-contract.json`.
- Transparently falls back to a deterministic SHA-256 hash-chained local audit record
  (`mode = "local_hash_chain"`) when the Hardhat node is not running (e.g., cloud static/lightweight deploy).
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

DEPLOY_FILE = Path(__file__).resolve().parent.parent / "blockchain" / "deployed-contract.json"
DEFAULT_RPC_URL = os.getenv("HARDHAT_RPC_URL", "http://127.0.0.1:8545")

STATUS_MAP = {"Pending": 0, "Approved": 1, "Hold": 2, "Rejected": 3, "Closed": 4}


class LedgerClient:
    def __init__(self) -> None:
        self.rpc_url = DEFAULT_RPC_URL
        self.w3 = None
        self.contract = None
        self.contract_address: Optional[str] = None
        self.account: Optional[str] = None
        self.network_name = "local_hash_chain"
        self.chain_id: Optional[int] = None
        self.connected = False
        self._try_connect()

    def _try_connect(self) -> None:
        if not DEPLOY_FILE.exists():
            return
        try:
            from web3 import Web3

            w3 = Web3(Web3.HTTPProvider(self.rpc_url, request_kwargs={"timeout": 2}))
            if not w3.is_connected():
                return
            info = json.loads(DEPLOY_FILE.read_text())
            address = Web3.to_checksum_address(info["address"])
            code = w3.eth.get_code(address)
            if not code or code == b"\x00":
                return
            accounts = w3.eth.accounts
            if not accounts:
                return
            self.w3 = w3
            self.account = accounts[0]
            self.contract_address = address
            self.contract = w3.eth.contract(address=address, abi=info["abi"])
            self.chain_id = int(w3.eth.chain_id)
            self.network_name = "hardhat_onchain"
            self.connected = True
        except Exception:
            self.connected = False
            self.network_name = "local_hash_chain"

    def status(self) -> Dict[str, Any]:
        # Re-check lazily if not connected yet
        if not self.connected:
            self._try_connect()
        return {
            "mode": self.network_name,
            "connected_onchain": self.connected,
            "contract_address": self.contract_address,
            "chain_id": self.chain_id,
            "rpc_url": self.rpc_url if self.connected else None,
            "operator_account": self.account,
        }

    def _local_chain_hash(
        self,
        conn: sqlite3.Connection,
        entity_code: str,
        event_type: str,
        amount: float,
        note: str,
        actor: str,
    ) -> Dict[str, Any]:
        row = conn.execute("SELECT tx_hash, id FROM ledger_events ORDER BY id DESC LIMIT 1").fetchone()
        prev_hash = row["tx_hash"] if row else "0x" + "0" * 64
        block_num = (row["id"] + 1) if row else 1
        payload = f"{prev_hash}|{block_num}|{entity_code}|{event_type}|{amount}|{note}|{actor}|{datetime.now(timezone.utc).isoformat()}"
        digest = "0x" + hashlib.sha256(payload.encode()).hexdigest()
        return {
            "tx_hash": digest,
            "block_number": block_num,
            "chain_mode": "local_hash_chain",
        }

    def _record_event_db(
        self,
        conn: sqlite3.Connection,
        entity_code: str,
        event_type: str,
        amount: float,
        note: str,
        actor: str,
        meta: Dict[str, Any],
    ) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO ledger_events (entity_code, event_type, amount, note, actor, tx_hash, block_number, chain_mode, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entity_code,
                event_type,
                float(amount),
                note,
                actor,
                meta["tx_hash"],
                int(meta["block_number"]),
                meta["chain_mode"],
                now,
            ),
        )
        return {**meta, "entity_code": entity_code, "event_type": event_type, "amount": amount, "note": note, "actor": actor, "created_at": now}

    def _send_tx(self, fn) -> Optional[Dict[str, Any]]:
        if not self.connected or not self.w3 or not self.account:
            return None
        try:
            tx_hash = fn.transact({"from": self.account})
            receipt = self.w3.eth.wait_for_transaction_receipt(tx_hash, timeout=10)
            return {
                "tx_hash": receipt["transactionHash"].hex(),
                "block_number": int(receipt["blockNumber"]),
                "chain_mode": "hardhat_onchain",
            }
        except Exception:
            return None

    def record_loan(
        self,
        conn: sqlite3.Connection,
        loan_code: str,
        applicant_email: str,
        principal: float,
        risk_score: float,
        risk_tier: str,
        insured: bool,
        actor: str,
    ) -> Dict[str, Any]:
        meta = None
        if self.connected and self.contract:
            applicant_hash = hashlib.sha256(applicant_email.encode()).digest()
            meta = self._send_tx(
                self.contract.functions.recordLoan(
                    loan_code,
                    applicant_hash,
                    int(round(principal)),
                    int(round(risk_score * 100)),
                    risk_tier,
                    bool(insured),
                )
            )
        if not meta:
            meta = self._local_chain_hash(conn, loan_code, "LOAN_SUBMITTED", principal, f"{risk_tier} risk ({risk_score}%)", actor)
        return self._record_event_db(conn, loan_code, "LOAN_SUBMITTED", principal, f"Risk: {risk_tier} ({risk_score}%)", actor, meta)

    def record_decision(
        self,
        conn: sqlite3.Connection,
        loan_code: str,
        new_status: str,
        amount: float,
        reason: str,
        actor: str,
    ) -> Dict[str, Any]:
        event_type = {
            "Approved": "LOAN_APPROVED_DISBURSED",
            "Hold": "LOAN_HELD",
            "Rejected": "LOAN_REJECTED",
        }.get(new_status, "LOAN_UPDATED")
        meta = None
        if self.connected and self.contract and new_status in STATUS_MAP:
            meta = self._send_tx(
                self.contract.functions.updateLoanDecision(loan_code, STATUS_MAP[new_status], reason)
            )
        if not meta:
            meta = self._local_chain_hash(conn, loan_code, event_type, amount, reason, actor)
        return self._record_event_db(conn, loan_code, event_type, amount, reason, actor, meta)

    def register_policy(
        self,
        conn: sqlite3.Connection,
        policy_code: str,
        loan_code: str,
        region: str,
        season: str,
        coverage_amount: float,
        threshold_mm: float,
        actor: str,
    ) -> Dict[str, Any]:
        meta = None
        if self.connected and self.contract:
            meta = self._send_tx(
                self.contract.functions.registerPolicy(
                    policy_code,
                    loan_code,
                    region,
                    season,
                    int(round(coverage_amount)),
                    int(round(threshold_mm)),
                )
            )
        note = f"Linked to {loan_code} | {region}, {season} | Trigger < {threshold_mm:.0f} mm"
        if not meta:
            meta = self._local_chain_hash(conn, policy_code, "POLICY_REGISTERED", coverage_amount, note, actor)
        return self._record_event_db(conn, policy_code, "POLICY_REGISTERED", coverage_amount, note, actor, meta)

    def execute_payout(
        self,
        conn: sqlite3.Connection,
        policy_code: str,
        loan_code: str,
        observed_mm: float,
        payout_amount: float,
        note: str,
        actor: str,
    ) -> Dict[str, Any]:
        meta = None
        if self.connected and self.contract:
            meta = self._send_tx(
                self.contract.functions.executeWeatherPayout(
                    policy_code,
                    int(round(observed_mm)),
                    int(round(payout_amount)),
                )
            )
        if not meta:
            meta = self._local_chain_hash(conn, policy_code, "WEATHER_PAYOUT_EXECUTED", payout_amount, note, actor)
        return self._record_event_db(conn, policy_code, "WEATHER_PAYOUT_EXECUTED", payout_amount, note, actor, meta)

    def record_repayment(
        self,
        conn: sqlite3.Connection,
        loan_code: str,
        amount: float,
        closed: bool,
        note: str,
        actor: str,
    ) -> Dict[str, Any]:
        event_type = "LOAN_CLOSED" if closed else "REPAYMENT_RECORDED"
        meta = None
        if self.connected and self.contract:
            meta = self._send_tx(
                self.contract.functions.recordRepayment(loan_code, int(round(amount)), note)
            )
        if not meta:
            meta = self._local_chain_hash(conn, loan_code, event_type, amount, note, actor)
        return self._record_event_db(conn, loan_code, event_type, amount, note, actor, meta)

    def record_generic(
        self,
        conn: sqlite3.Connection,
        entity_code: str,
        event_type: str,
        amount: float,
        note: str,
        actor: str,
    ) -> Dict[str, Any]:
        meta = self._local_chain_hash(conn, entity_code, event_type, amount, note, actor)
        return self._record_event_db(conn, entity_code, event_type, amount, note, actor, meta)
