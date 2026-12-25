"""SQLite schema initialization and rich synthetic seed data for AgriTrust."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict

from auth import hash_password
from blockchain_client import LedgerClient
from ml.risk_engine import RiskEngine
from weather.rainfall_service import calculate_payout, get_baseline

DB_PATH = Path(__file__).resolve().parent / "agritrust.db"


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('farmer', 'bank', 'insurance')),
            region TEXT DEFAULT 'Maharashtra',
            phone TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS insurance_fund (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            initial_corpus REAL NOT NULL,
            current_balance REAL NOT NULL,
            total_paid_out REAL NOT NULL DEFAULT 0,
            total_premiums_collected REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS loans (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            loan_code TEXT UNIQUE NOT NULL,
            farmer_id INTEGER NOT NULL REFERENCES users(id),
            crop_type TEXT NOT NULL,
            region TEXT NOT NULL,
            season TEXT NOT NULL,
            land_acres REAL NOT NULL,
            annual_income REAL NOT NULL,
            existing_debt REAL NOT NULL,
            irrigation_type TEXT NOT NULL,
            repayment_score INTEGER NOT NULL DEFAULT 680,
            loan_amount REAL NOT NULL,
            disbursed_amount REAL NOT NULL DEFAULT 0,
            outstanding_balance REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL CHECK(status IN ('Pending', 'Approved', 'Hold', 'Rejected', 'Closed')),
            decision_reason TEXT DEFAULT '',
            decided_by TEXT DEFAULT '',
            insured INTEGER NOT NULL DEFAULT 0,
            wants_insurance INTEGER NOT NULL DEFAULT 0,
            coverage_plan TEXT DEFAULT 'none',
            risk_score REAL NOT NULL,
            risk_tier TEXT NOT NULL,
            needs_bank_review INTEGER NOT NULL DEFAULT 0,
            review_status TEXT DEFAULT 'None',
            review_note TEXT DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS xai_explanations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            loan_code TEXT UNIQUE NOT NULL REFERENCES loans(loan_code) ON DELETE CASCADE,
            risk_score REAL NOT NULL,
            risk_probability REAL NOT NULL,
            risk_tier TEXT NOT NULL,
            base_risk_score REAL NOT NULL,
            recommendation TEXT NOT NULL,
            model_type TEXT NOT NULL,
            xai_engine TEXT NOT NULL,
            contributions_json TEXT NOT NULL,
            summary_points_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS policies (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            policy_code TEXT UNIQUE NOT NULL,
            loan_code TEXT UNIQUE NOT NULL REFERENCES loans(loan_code) ON DELETE CASCADE,
            farmer_id INTEGER NOT NULL REFERENCES users(id),
            plan_name TEXT NOT NULL,
            region TEXT NOT NULL,
            season TEXT NOT NULL,
            coverage_amount REAL NOT NULL,
            premium_amount REAL NOT NULL,
            rainfall_threshold_mm REAL NOT NULL,
            conditions_text TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            payout_executed INTEGER NOT NULL DEFAULT 0,
            payout_amount REAL NOT NULL DEFAULT 0,
            observed_rainfall_mm REAL,
            eligibility_status TEXT NOT NULL DEFAULT 'Awaiting Verification',
            eligibility_reason TEXT DEFAULT '',
            verified_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS weather_readings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            region TEXT NOT NULL,
            season TEXT NOT NULL,
            station_id TEXT NOT NULL,
            historical_avg_mm REAL NOT NULL,
            threshold_mm REAL NOT NULL,
            actual_mm REAL NOT NULL,
            deficit_pct REAL NOT NULL,
            severity TEXT NOT NULL,
            scenario TEXT NOT NULL,
            source TEXT NOT NULL,
            recorded_by TEXT NOT NULL,
            recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS payouts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            policy_code TEXT UNIQUE NOT NULL REFERENCES policies(policy_code),
            loan_code TEXT NOT NULL REFERENCES loans(loan_code),
            observed_rainfall_mm REAL NOT NULL,
            threshold_mm REAL NOT NULL,
            shortfall_pct REAL NOT NULL,
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            tx_hash TEXT NOT NULL,
            executed_by TEXT NOT NULL,
            executed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS repayments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            loan_code TEXT NOT NULL REFERENCES loans(loan_code),
            amount REAL NOT NULL,
            source TEXT NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            note TEXT DEFAULT '',
            tx_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS bank_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            loan_code TEXT NOT NULL REFERENCES loans(loan_code),
            action TEXT NOT NULL,
            note TEXT NOT NULL,
            reviewed_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ledger_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_code TEXT NOT NULL,
            event_type TEXT NOT NULL,
            amount REAL NOT NULL,
            note TEXT NOT NULL,
            actor TEXT NOT NULL,
            tx_hash TEXT NOT NULL,
            block_number INTEGER NOT NULL,
            chain_mode TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        """
    )
    conn.commit()


INSURANCE_PLANS: Dict[str, Dict] = {
    "standard": {
        "name": "Standard Drought Shield (60%)",
        "coverage_ratio": 0.60,
        "premium_rate": 0.032,
        "threshold_factor": 1.0,
        "conditions": "Triggers if verified seasonal rainfall drops below 100% of the regional drought threshold. One payout per policy/season. Paid directly to reduce loan balance.",
    },
    "comprehensive": {
        "name": "Comprehensive Monsoon Guard (85%)",
        "coverage_ratio": 0.85,
        "premium_rate": 0.048,
        "threshold_factor": 1.06,
        "conditions": "Higher trigger sensitivity (106% of baseline threshold) and 85% coverage of loan principal. Tiered payout: 40% / 70% / 100% of insured sum. One payout per season.",
    },
}


def seed_if_empty(conn: sqlite3.Connection, risk_engine: RiskEngine, ledger: LedgerClient) -> None:
    count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if count > 0:
        return

    now = datetime.now(timezone.utc)
    ts = lambda days_ago: (now - timedelta(days=days_ago)).isoformat()

    # Initialize Demo Insurance Fund: ₹50,00,000
    conn.execute(
        """
        INSERT INTO insurance_fund (id, initial_corpus, current_balance, total_paid_out, total_premiums_collected, updated_at)
        VALUES (1, 5000000, 5000000, 0, 0, ?)
        """,
        (ts(30),),
    )
    ledger.record_generic(conn, "FUND", "POOL_INITIALIZED", 5000000, "Demo AgriTrust Insurance Fund corpus", "system")

    # Seed users (demo credentials printed openly in README + login screen)
    demo_users = [
        ("Ravi Deshmukh", "farmer@agritrust.demo", "farmer123", "farmer", "Maharashtra", "+91 98230 11204"),
        ("Ananya Reddy", "ananya@agritrust.demo", "farmer123", "farmer", "Andhra Pradesh", "+91 98490 33182"),
        ("Gurpreet Singh", "gurpreet@agritrust.demo", "farmer123", "farmer", "Punjab", "+91 98140 55210"),
        ("Lakshmi Devi", "lakshmi@agritrust.demo", "farmer123", "farmer", "Karnataka", "+91 98450 77814"),
        ("Priya Kulkarni", "bank@agritrust.demo", "bank123", "bank", "Maharashtra", "+91 98201 44001"),
        ("Vikram Nair", "insurance@agritrust.demo", "insure123", "insurance", "Karnataka", "+91 98800 66201"),
    ]
    user_ids: Dict[str, int] = {}
    for name, email, pw, role, region, phone in demo_users:
        cur = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, region, phone, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (name, email, hash_password(pw), role, region, phone, ts(28)),
        )
        user_ids[email] = int(cur.lastrowid)

    # Seed weather readings
    readings = [
        ("Maharashtra", "Kharif 2026", 312.0, "Severe Deficit", "severe_drought", 4),
        ("Punjab", "Kharif 2026", 518.0, "Normal", "normal", 6),
        ("Karnataka", "Kharif 2026", 442.0, "Moderate Deficit", "moderate_drought", 3),
        ("Andhra Pradesh", "Kharif 2026", 640.0, "Normal", "normal", 5),
    ]
    for region, season, actual_mm, severity, scenario, days_ago in readings:
        b = get_baseline(region, season)
        deficit_pct = round(max(0.0, (b.historical_avg_mm - actual_mm) / b.historical_avg_mm * 100.0), 1)
        conn.execute(
            """
            INSERT INTO weather_readings (region, season, station_id, historical_avg_mm, threshold_mm, actual_mm, deficit_pct, severity, scenario, source, recorded_by, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                region,
                season,
                b.station_id,
                b.historical_avg_mm,
                b.default_threshold_mm,
                actual_mm,
                deficit_pct,
                severity,
                scenario,
                "Simulated IMD-Style Weather Oracle",
                "insurance@agritrust.demo",
                ts(days_ago),
            ),
        )

    def insert_loan(spec: Dict) -> None:
        xai = risk_engine.assess(spec)
        loan_code = spec["loan_code"]
        farmer_id = user_ids[spec["email"]]
        status = spec["status"]
        disbursed = spec["loan_amount"] if status in ("Approved", "Closed") else 0.0
        balance = spec.get("balance", disbursed)
        plan_key = spec.get("plan", "none")
        insured_flag = 1 if plan_key != "none" and status in ("Approved", "Closed") else 0

        conn.execute(
            """
            INSERT INTO loans (
                loan_code, farmer_id, crop_type, region, season, land_acres, annual_income,
                existing_debt, irrigation_type, repayment_score, loan_amount, disbursed_amount,
                outstanding_balance, status, decision_reason, decided_by, insured, wants_insurance,
                coverage_plan, risk_score, risk_tier, needs_bank_review, review_status, review_note,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                loan_code,
                farmer_id,
                spec["crop_type"],
                spec["region"],
                spec["season"],
                spec["land_acres"],
                spec["annual_income"],
                spec["existing_debt"],
                spec["irrigation_type"],
                spec["repayment_score"],
                spec["loan_amount"],
                disbursed,
                balance,
                status,
                spec.get("decision_reason", ""),
                "bank@agritrust.demo" if status != "Pending" else "",
                insured_flag,
                1 if plan_key != "none" else 0,
                plan_key,
                xai["risk_score"],
                xai["risk_tier"],
                spec.get("needs_bank_review", 0),
                spec.get("review_status", "None"),
                spec.get("review_note", ""),
                ts(spec["days_ago"]),
                ts(max(1, spec["days_ago"] - 2)),
            ),
        )

        conn.execute(
            """
            INSERT INTO xai_explanations (
                loan_code, risk_score, risk_probability, risk_tier, base_risk_score,
                recommendation, model_type, xai_engine, contributions_json, summary_points_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                loan_code,
                xai["risk_score"],
                xai["risk_probability"],
                xai["risk_tier"],
                xai["base_risk_score"],
                xai["recommendation"],
                xai["model_type"],
                xai["xai_engine"],
                json.dumps(xai["contributions"]),
                json.dumps(xai["summary_points"]),
                ts(spec["days_ago"]),
            ),
        )

        ledger.record_loan(
            conn, loan_code, spec["email"], spec["loan_amount"], xai["risk_score"], xai["risk_tier"], insured_flag == 1, spec["email"]
        )

        if status != "Pending":
            ledger_status = "Approved" if status == "Closed" else status
            ledger.record_decision(
                conn, loan_code, ledger_status, spec["loan_amount"], spec.get("decision_reason", "Reviewed"), "bank@agritrust.demo"
            )

        if insured_flag == 1:
            plan = INSURANCE_PLANS[plan_key]
            base = get_baseline(spec["region"], spec["season"])
            coverage = round(spec["loan_amount"] * plan["coverage_ratio"], 0)
            premium = round(spec["loan_amount"] * plan["premium_rate"], 0)
            threshold = round(base.default_threshold_mm * plan["threshold_factor"], 1)
            policy_code = f"POL-{loan_code.split('-')[-1]}"

            conn.execute(
                """
                INSERT INTO policies (
                    policy_code, loan_code, farmer_id, plan_name, region, season,
                    coverage_amount, premium_amount, rainfall_threshold_mm, conditions_text,
                    active, payout_executed, payout_amount, observed_rainfall_mm,
                    eligibility_status, eligibility_reason, verified_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, NULL, 'Awaiting Verification', '', NULL, ?)
                """,
                (
                    policy_code,
                    loan_code,
                    farmer_id,
                    plan["name"],
                    spec["region"],
                    spec["season"],
                    coverage,
                    premium,
                    threshold,
                    plan["conditions"],
                    ts(spec["days_ago"] - 1),
                ),
            )
            conn.execute(
                "UPDATE insurance_fund SET total_premiums_collected = total_premiums_collected + ?, updated_at = ? WHERE id = 1",
                (premium, ts(spec["days_ago"] - 1)),
            )
            ledger.register_policy(conn, policy_code, loan_code, spec["region"], spec["season"], coverage, threshold, "insurance@agritrust.demo")

            if spec.get("execute_payout_mm") is not None:
                obs = float(spec["execute_payout_mm"])
                calc = calculate_payout(obs, threshold, coverage, disbursed)
                if calc["eligible"] and calc["calculated_amount"] > 0:
                    payout_amt = calc["calculated_amount"]
                    new_bal = max(0.0, disbursed - payout_amt)
                    ev = ledger.execute_payout(
                        conn, policy_code, loan_code, obs, payout_amt, calc["reason"], "insurance@agritrust.demo"
                    )
                    conn.execute(
                        """
                        UPDATE policies
                        SET payout_executed = 1, payout_amount = ?, observed_rainfall_mm = ?,
                            eligibility_status = 'Paid Out', eligibility_reason = ?, verified_at = ?
                        WHERE policy_code = ?
                        """,
                        (payout_amt, obs, calc["reason"], ts(2), policy_code),
                    )
                    conn.execute(
                        """
                        INSERT INTO payouts (policy_code, loan_code, observed_rainfall_mm, threshold_mm, shortfall_pct, amount, balance_before, balance_after, tx_hash, executed_by, executed_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            policy_code, loan_code, obs, threshold, calc["shortfall_pct"],
                            payout_amt, disbursed, new_bal, ev["tx_hash"], "insurance@agritrust.demo", ts(2)
                        ),
                    )
                    conn.execute(
                        """
                        INSERT INTO repayments (loan_code, amount, source, balance_before, balance_after, note, tx_hash, created_at)
                        VALUES (?, ?, 'Insurance Payout', ?, ?, ?, ?, ?)
                        """,
                        (loan_code, payout_amt, disbursed, new_bal, f"Automated weather payout ({policy_code})", ev["tx_hash"], ts(2)),
                    )
                    conn.execute(
                        "UPDATE insurance_fund SET current_balance = current_balance - ?, total_paid_out = total_paid_out + ?, updated_at = ? WHERE id = 1",
                        (payout_amt, payout_amt, ts(2)),
                    )
                    needs_review = 1 if new_bal > 0 else 0
                    conn.execute(
                        "UPDATE loans SET outstanding_balance = ?, needs_bank_review = ?, review_status = ?, updated_at = ? WHERE loan_code = ?",
                        (new_bal, needs_review, "Pending Review" if needs_review else "Resolved", ts(2), loan_code),
                    )

        if spec.get("farmer_repayment", 0) > 0:
            repay_amt = float(spec["farmer_repayment"])
            cur_bal = conn.execute("SELECT outstanding_balance FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()[0]
            applied = min(repay_amt, cur_bal)
            after_bal = max(0.0, cur_bal - applied)
            closed = after_bal == 0
            ev = ledger.record_repayment(conn, loan_code, applied, closed, "Borrower seasonal harvest repayment", spec["email"])
            conn.execute(
                """
                INSERT INTO repayments (loan_code, amount, source, balance_before, balance_after, note, tx_hash, created_at)
                VALUES (?, ?, 'Farmer Repayment', ?, ?, ?, ?, ?)
                """,
                (loan_code, applied, cur_bal, after_bal, "Harvest installment via AgriTrust portal", ev["tx_hash"], ts(1)),
            )
            conn.execute(
                "UPDATE loans SET outstanding_balance = ?, status = ?, needs_bank_review = 0, review_status = ? WHERE loan_code = ?",
                (after_bal, "Closed" if closed else status, "Resolved" if closed else "None", loan_code),
            )

    seeds = [
        # 1. Insured loan in Maharashtra — drought already triggered payout, partial shortfall remains for bank review!
        {
            "loan_code": "LN-2026-101",
            "email": "farmer@agritrust.demo",
            "crop_type": "Cotton",
            "region": "Maharashtra",
            "season": "Kharif 2026",
            "land_acres": 4.2,
            "annual_income": 280000,
            "existing_debt": 75000,
            "irrigation_type": "Borewell",
            "repayment_score": 690,
            "loan_amount": 150000,
            "status": "Approved",
            "plan": "standard",
            "decision_reason": "Approved with Standard Drought Shield due to cotton rainfall sensitivity.",
            "execute_payout_mm": 312.0,
            "review_note": "Insurance payout covered ₹90,000; ₹60,000 remaining eligible for bank restructuring review.",
            "days_ago": 24,
        },
        # 2. Active insured loan awaiting weather verification (perfect live demo target!)
        {
            "loan_code": "LN-2026-102",
            "email": "farmer@agritrust.demo",
            "crop_type": "Rice",
            "region": "Karnataka",
            "season": "Kharif 2026",
            "land_acres": 5.5,
            "annual_income": 420000,
            "existing_debt": 50000,
            "irrigation_type": "Canal",
            "repayment_score": 735,
            "loan_amount": 120000,
            "status": "Approved",
            "plan": "comprehensive",
            "decision_reason": "Low-medium risk profile with canal irrigation and strong repayment history.",
            "days_ago": 15,
        },
        # 3. Pending new loan application for bank review queue
        {
            "loan_code": "LN-2026-103",
            "email": "ananya@agritrust.demo",
            "crop_type": "Groundnut",
            "region": "Andhra Pradesh",
            "season": "Kharif 2026",
            "land_acres": 3.0,
            "annual_income": 210000,
            "existing_debt": 95000,
            "irrigation_type": "Rainfed",
            "repayment_score": 612,
            "loan_amount": 140000,
            "status": "Pending",
            "plan": "comprehensive",
            "days_ago": 2,
        },
        # 4. Low-risk Punjab wheat loan — fully repaid & closed
        {
            "loan_code": "LN-2026-104",
            "email": "gurpreet@agritrust.demo",
            "crop_type": "Wheat",
            "region": "Punjab",
            "season": "Kharif 2026",
            "land_acres": 10.5,
            "annual_income": 760000,
            "existing_debt": 40000,
            "irrigation_type": "Drip / Sprinkler",
            "repayment_score": 805,
            "loan_amount": 180000,
            "status": "Approved",
            "plan": "standard",
            "decision_reason": "Low risk borrower with irrigated acreage and strong cash flow.",
            "farmer_repayment": 180000,
            "days_ago": 27,
        },
        # 5. Uninsured loan facing drought — shortfall requires bank review!
        {
            "loan_code": "LN-2026-105",
            "email": "lakshmi@agritrust.demo",
            "crop_type": "Pulses",
            "region": "Karnataka",
            "season": "Kharif 2026",
            "land_acres": 2.8,
            "annual_income": 190000,
            "existing_debt": 45000,
            "irrigation_type": "Rainfed",
            "repayment_score": 655,
            "loan_amount": 95000,
            "status": "Approved",
            "plan": "none",
            "needs_bank_review": 1,
            "review_status": "Pending Review",
            "review_note": "Uninsured loan in moderate deficit zone. No insurance payout available; bank review required for tenure extension.",
            "decision_reason": "Approved uninsured on farmer opt-out; flagged for seasonal monitoring.",
            "days_ago": 19,
        },
        # 6. Rejected high-risk loan with explicit recorded reason
        {
            "loan_code": "LN-2026-106",
            "email": "ananya@agritrust.demo",
            "crop_type": "Cotton",
            "region": "Maharashtra",
            "season": "Kharif 2026",
            "land_acres": 1.6,
            "annual_income": 130000,
            "existing_debt": 145000,
            "irrigation_type": "Rainfed",
            "repayment_score": 510,
            "loan_amount": 220000,
            "status": "Rejected",
            "plan": "none",
            "decision_reason": "Existing debt exceeds 110% of annual income and requested loan is 1.69x income on rainfed land.",
            "days_ago": 11,
        },
        # 7. Active uninsured pending application for bank decision
        {
            "loan_code": "LN-2026-107",
            "email": "gurpreet@agritrust.demo",
            "crop_type": "Sugarcane",
            "region": "Punjab",
            "season": "Kharif 2026",
            "land_acres": 6.4,
            "annual_income": 510000,
            "existing_debt": 110000,
            "irrigation_type": "Canal",
            "repayment_score": 740,
            "loan_amount": 210000,
            "status": "Pending",
            "plan": "none",
            "days_ago": 1,
        },
    ]

    for spec in seeds:
        insert_loan(spec)

    conn.commit()
