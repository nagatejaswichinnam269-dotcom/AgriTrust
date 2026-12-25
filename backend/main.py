"""
AgriTrust FastAPI Backend
Explainable AI-Based Farmer Loan Risk Assessment & Weather-Triggered Insurance Platform
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from auth import (
    create_access_token,
    get_current_user,
    hash_password,
    require_roles,
    verify_password,
)
from blockchain_client import LedgerClient
from db import INSURANCE_PLANS, get_conn, init_schema, seed_if_empty
from ml.risk_engine import RiskEngine
from ml.train_model import CROP_RISK_MAP, IRRIGATION_MAP, REGION_VOLATILITY_MAP
from weather.rainfall_service import (
    ALL_REGIONS,
    ALL_SEASONS,
    calculate_payout,
    classify_severity,
    get_baseline,
    list_region_baselines,
    simulate_rainfall,
)

app = FastAPI(
    title="AgriTrust API",
    description="Explainable AI (Scikit-learn + SHAP) Farmer Loan Risk & Parametric Weather Insurance Platform",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize ML/XAI engine, Blockchain ledger adapter, and SQLite DB on startup
risk_engine = RiskEngine()
ledger = LedgerClient()

with get_conn() as _conn:
    init_schema(_conn)
    seed_if_empty(_conn, risk_engine, ledger)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------

class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=120)
    password: str = Field(min_length=6, max_length=100)
    role: Literal["farmer", "bank", "insurance"] = "farmer"
    region: str = "Maharashtra"
    phone: str = ""


class LoginRequest(BaseModel):
    email: str
    password: str


class LoanApplicationRequest(BaseModel):
    crop_type: str
    region: str
    season: str = "Kharif 2026"
    land_acres: float = Field(gt=0, le=500)
    annual_income: float = Field(gt=0, le=50_000_000)
    existing_debt: float = Field(ge=0, le=50_000_000)
    irrigation_type: str
    repayment_score: int = Field(default=680, ge=300, le=900)
    loan_amount: float = Field(gt=0, le=10_000_000)
    wants_insurance: bool = True
    coverage_plan: Literal["none", "standard", "comprehensive"] = "standard"


class BankDecisionRequest(BaseModel):
    decision: Literal["Approved", "Hold", "Rejected"]
    reason: str = Field(min_length=3, max_length=400)
    activate_insurance: bool = True
    coverage_plan: Optional[Literal["none", "standard", "comprehensive"]] = None


class BankReviewRequest(BaseModel):
    action: Literal["Restructured", "Extended Tenure", "Payment Reminder Sent", "Marked Recovery", "Cleared Review"]
    note: str = Field(min_length=3, max_length=400)


class InsuranceEnrollRequest(BaseModel):
    plan: Literal["standard", "comprehensive"] = "standard"


class RepaymentRequest(BaseModel):
    amount: float = Field(gt=0)
    note: str = "Borrower repayment via AgriTrust portal"


class WeatherVerifyRequest(BaseModel):
    region: str
    season: str = "Kharif 2026"
    scenario: Literal["normal", "moderate_drought", "severe_drought", "excess", "custom"] = "moderate_drought"
    custom_rainfall_mm: Optional[float] = Field(default=None, ge=0, le=3000)
    auto_execute_payouts: bool = False


class PayoutRequest(BaseModel):
    observed_rainfall_mm: float = Field(ge=0, le=3000)


class FundTopUpRequest(BaseModel):
    amount: float = Field(gt=0, le=50_000_000)


# ---------------------------------------------------------------------------
# Serialization Helpers
# ---------------------------------------------------------------------------

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _serialize_loan(conn: sqlite3.Connection, row: sqlite3.Row) -> Dict[str, Any]:
    loan_code = row["loan_code"]
    xai_row = conn.execute("SELECT * FROM xai_explanations WHERE loan_code = ?", (loan_code,)).fetchone()
    pol_row = conn.execute("SELECT * FROM policies WHERE loan_code = ?", (loan_code,)).fetchone()
    rep_rows = conn.execute(
        "SELECT * FROM repayments WHERE loan_code = ? ORDER BY id DESC", (loan_code,)
    ).fetchall()
    rev_rows = conn.execute(
        "SELECT * FROM bank_reviews WHERE loan_code = ? ORDER BY id DESC", (loan_code,)
    ).fetchall()
    farmer = conn.execute("SELECT id, name, email, region, phone FROM users WHERE id = ?", (row["farmer_id"],)).fetchone()

    xai = None
    if xai_row:
        contributions = json.loads(xai_row["contributions_json"])
        xai = {
            "risk_score": xai_row["risk_score"],
            "risk_probability": xai_row["risk_probability"],
            "risk_tier": xai_row["risk_tier"],
            "base_risk_score": xai_row["base_risk_score"],
            "recommendation": xai_row["recommendation"],
            "model_type": xai_row["model_type"],
            "xai_engine": xai_row["xai_engine"],
            "contributions": contributions,
            "summary_points": json.loads(xai_row["summary_points_json"]),
            "top_risk_factors": [c for c in contributions if c["shap_value"] > 0][:3],
            "top_protective_factors": [c for c in contributions if c["shap_value"] < 0][:3],
        }

    policy = dict(pol_row) if pol_row else None
    if policy:
        policy["active"] = bool(policy["active"])
        policy["payout_executed"] = bool(policy["payout_executed"])

    return {
        **dict(row),
        "insured": bool(row["insured"]),
        "wants_insurance": bool(row["wants_insurance"]),
        "needs_bank_review": bool(row["needs_bank_review"]),
        "farmer_name": farmer["name"] if farmer else "Farmer",
        "farmer_email": farmer["email"] if farmer else "",
        "farmer_phone": farmer["phone"] if farmer else "",
        "xai": xai,
        "policy": policy,
        "repayments": [dict(r) for r in rep_rows],
        "bank_reviews": [dict(r) for r in rev_rows],
    }


def _next_loan_code(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT MAX(id) FROM loans").fetchone()
    next_num = (row[0] or 0) + 101
    return f"LN-2026-{next_num}"


def _next_policy_code(loan_code: str) -> str:
    return f"POL-{loan_code.split('-')[-1]}"


# ---------------------------------------------------------------------------
# Health & Metadata
# ---------------------------------------------------------------------------

@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "service": "AgriTrust API",
        "mode": "live_fastapi",
        "ml_model": risk_engine.meta["model_type"],
        "xai_engine": risk_engine.meta["xai_engine"],
        "blockchain": ledger.status(),
        "timestamp": _now_iso(),
    }


@app.get("/api/meta")
def metadata():
    return {
        "crops": list(CROP_RISK_MAP.keys()),
        "regions": ALL_REGIONS,
        "seasons": ALL_SEASONS,
        "irrigation_types": list(IRRIGATION_MAP.keys()),
        "insurance_plans": INSURANCE_PLANS,
        "region_baselines": list_region_baselines(),
        "model_metrics": risk_engine.meta,
        "blockchain": ledger.status(),
        "demo_accounts": [
            {"role": "farmer", "email": "farmer@agritrust.demo", "password": "farmer123", "name": "Ravi Deshmukh"},
            {"role": "bank", "email": "bank@agritrust.demo", "password": "bank123", "name": "Priya Kulkarni"},
            {"role": "insurance", "email": "insurance@agritrust.demo", "password": "insure123", "name": "Vikram Nair"},
        ],
    }


# ---------------------------------------------------------------------------
# Auth Routes
# ---------------------------------------------------------------------------

@app.post("/api/auth/register", status_code=201)
def register(payload: RegisterRequest):
    email = payload.email.strip().lower()
    with get_conn() as conn:
        exists = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if exists:
            raise HTTPException(status_code=400, detail="An account with this email already exists.")
        cur = conn.execute(
            """
            INSERT INTO users (name, email, password_hash, role, region, phone, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.name.strip(),
                email,
                hash_password(payload.password),
                payload.role,
                payload.region,
                payload.phone.strip(),
                _now_iso(),
            ),
        )
        conn.commit()
        user_id = int(cur.lastrowid)

    user_info = {
        "id": user_id,
        "name": payload.name.strip(),
        "email": email,
        "role": payload.role,
        "region": payload.region,
        "phone": payload.phone.strip(),
    }
    token = create_access_token({"sub": str(user_id), "email": email, "role": payload.role, "name": user_info["name"]})
    return {"access_token": token, "token_type": "bearer", "user": user_info}


@app.post("/api/auth/login")
def login(payload: LoginRequest):
    email = payload.email.strip().lower()
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user_info = {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "region": row["region"],
        "phone": row["phone"],
    }
    token = create_access_token({"sub": str(row["id"]), "email": row["email"], "role": row["role"], "name": row["name"]})
    return {"access_token": token, "token_type": "bearer", "user": user_info}


@app.get("/api/auth/me")
def me(user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("SELECT id, name, email, role, region, phone, created_at FROM users WHERE id = ?", (int(user["sub"]),)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="User not found.")
    return dict(row)


# ---------------------------------------------------------------------------
# Loans & Explainable AI
# ---------------------------------------------------------------------------

@app.post("/api/loans/preview-risk")
def preview_risk(payload: LoanApplicationRequest):
    """Run live Scikit-learn + SHAP assessment without persisting the application."""
    assessment = risk_engine.assess(payload.model_dump())
    return assessment


@app.post("/api/loans", status_code=201)
def create_loan(payload: LoanApplicationRequest, user: Dict[str, Any] = Depends(require_roles("farmer"))):
    app_data = payload.model_dump()
    xai = risk_engine.assess(app_data)
    plan_key = payload.coverage_plan if payload.wants_insurance else "none"
    now = _now_iso()

    with get_conn() as conn:
        loan_code = _next_loan_code(conn)
        conn.execute(
            """
            INSERT INTO loans (
                loan_code, farmer_id, crop_type, region, season, land_acres, annual_income,
                existing_debt, irrigation_type, repayment_score, loan_amount, disbursed_amount,
                outstanding_balance, status, decision_reason, decided_by, insured, wants_insurance,
                coverage_plan, risk_score, risk_tier, needs_bank_review, review_status, review_note,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'Pending', '', '', 0, ?, ?, ?, ?, 0, 'None', '', ?, ?)
            """,
            (
                loan_code,
                int(user["sub"]),
                payload.crop_type,
                payload.region,
                payload.season,
                payload.land_acres,
                payload.annual_income,
                payload.existing_debt,
                payload.irrigation_type,
                payload.repayment_score,
                payload.loan_amount,
                1 if plan_key != "none" else 0,
                plan_key,
                xai["risk_score"],
                xai["risk_tier"],
                now,
                now,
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
                now,
            ),
        )
        ledger.record_loan(
            conn, loan_code, user["email"], payload.loan_amount, xai["risk_score"], xai["risk_tier"], plan_key != "none", user["email"]
        )
        conn.commit()
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        return _serialize_loan(conn, row)


@app.get("/api/loans")
def list_loans(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    risk_tier: Optional[str] = Query(default=None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    clauses: List[str] = []
    params: List[Any] = []
    if user["role"] == "farmer":
        clauses.append("farmer_id = ?")
        params.append(int(user["sub"]))
    if status_filter and status_filter != "All":
        clauses.append("status = ?")
        params.append(status_filter)
    if risk_tier and risk_tier != "All":
        clauses.append("risk_tier = ?")
        params.append(risk_tier)

    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    with get_conn() as conn:
        rows = conn.execute(f"SELECT * FROM loans {where} ORDER BY id DESC", params).fetchall()
        return [_serialize_loan(conn, r) for r in rows]


@app.get("/api/loans/{loan_code}")
def get_loan(loan_code: str, user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Loan not found.")
        if user["role"] == "farmer" and row["farmer_id"] != int(user["sub"]):
            raise HTTPException(status_code=403, detail="You can only view your own loan applications.")
        return _serialize_loan(conn, row)


# ---------------------------------------------------------------------------
# Bank Officer Decisions & Unpaid Balance Reviews
# ---------------------------------------------------------------------------

def _activate_policy(conn: sqlite3.Connection, loan_row: sqlite3.Row, plan_key: str, actor: str) -> Optional[Dict[str, Any]]:
    if plan_key not in INSURANCE_PLANS:
        return None
    existing = conn.execute("SELECT * FROM policies WHERE loan_code = ?", (loan_row["loan_code"],)).fetchone()
    if existing:
        return dict(existing)

    plan = INSURANCE_PLANS[plan_key]
    base = get_baseline(loan_row["region"], loan_row["season"])
    coverage = round(float(loan_row["loan_amount"]) * plan["coverage_ratio"], 0)
    premium = round(float(loan_row["loan_amount"]) * plan["premium_rate"], 0)
    threshold = round(base.default_threshold_mm * plan["threshold_factor"], 1)
    policy_code = _next_policy_code(loan_row["loan_code"])
    now = _now_iso()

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
            loan_row["loan_code"],
            loan_row["farmer_id"],
            plan["name"],
            loan_row["region"],
            loan_row["season"],
            coverage,
            premium,
            threshold,
            plan["conditions"],
            now,
        ),
    )
    conn.execute(
        "UPDATE loans SET insured = 1, wants_insurance = 1, coverage_plan = ?, updated_at = ? WHERE loan_code = ?",
        (plan_key, now, loan_row["loan_code"]),
    )
    conn.execute(
        "UPDATE insurance_fund SET total_premiums_collected = total_premiums_collected + ?, updated_at = ? WHERE id = 1",
        (premium, now),
    )
    ledger.register_policy(conn, policy_code, loan_row["loan_code"], loan_row["region"], loan_row["season"], coverage, threshold, actor)
    return dict(conn.execute("SELECT * FROM policies WHERE policy_code = ?", (policy_code,)).fetchone())


@app.post("/api/loans/{loan_code}/decision")
def decide_loan(
    loan_code: str,
    payload: BankDecisionRequest,
    user: Dict[str, Any] = Depends(require_roles("bank")),
):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Loan application not found.")
        if row["status"] in ("Approved", "Closed"):
            raise HTTPException(status_code=400, detail=f"Loan is already {row['status']}.")

        now = _now_iso()
        disbursed = float(row["loan_amount"]) if payload.decision == "Approved" else 0.0
        balance = disbursed if payload.decision == "Approved" else 0.0

        conn.execute(
            """
            UPDATE loans
            SET status = ?, disbursed_amount = ?, outstanding_balance = ?,
                decision_reason = ?, decided_by = ?, updated_at = ?
            WHERE loan_code = ?
            """,
            (payload.decision, disbursed, balance, payload.reason.strip(), user["email"], now, loan_code),
        )
        ledger.record_decision(conn, loan_code, payload.decision, float(row["loan_amount"]), payload.reason.strip(), user["email"])

        if payload.decision == "Approved":
            chosen_plan = payload.coverage_plan if payload.coverage_plan is not None else row["coverage_plan"]
            if payload.activate_insurance and chosen_plan in INSURANCE_PLANS:
                _activate_policy(conn, row, chosen_plan, user["email"])

        conn.commit()
        updated = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        return _serialize_loan(conn, updated)


@app.post("/api/loans/{loan_code}/review")
def review_unpaid_balance(
    loan_code: str,
    payload: BankReviewRequest,
    user: Dict[str, Any] = Depends(require_roles("bank")),
):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Loan not found.")
        now = _now_iso()
        resolved = payload.action == "Cleared Review"
        conn.execute(
            """
            INSERT INTO bank_reviews (loan_code, action, note, reviewed_by, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (loan_code, payload.action, payload.note.strip(), user["email"], now),
        )
        conn.execute(
            """
            UPDATE loans
            SET needs_bank_review = ?, review_status = ?, review_note = ?, updated_at = ?
            WHERE loan_code = ?
            """,
            (0 if resolved else 1, "Resolved" if resolved else payload.action, payload.note.strip(), now, loan_code),
        )
        ledger.record_generic(conn, loan_code, f"BANK_REVIEW_{payload.action.upper().replace(' ', '_')}", row["outstanding_balance"], payload.note.strip(), user["email"])
        conn.commit()
        updated = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        return _serialize_loan(conn, updated)


# ---------------------------------------------------------------------------
# Insurance Enrollment, Weather Verification & Payout Execution
# ---------------------------------------------------------------------------

@app.post("/api/loans/{loan_code}/enroll-insurance")
def enroll_insurance(
    loan_code: str,
    payload: InsuranceEnrollRequest,
    user: Dict[str, Any] = Depends(require_roles("farmer", "insurance")),
):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Loan not found.")
        if user["role"] == "farmer" and row["farmer_id"] != int(user["sub"]):
            raise HTTPException(status_code=403, detail="Unauthorized.")
        if row["status"] != "Approved":
            raise HTTPException(status_code=400, detail="Insurance policy can only be activated for an approved loan.")
        if row["insured"]:
            raise HTTPException(status_code=400, detail="An active insurance policy is already linked to this loan.")

        _activate_policy(conn, row, payload.plan, user["email"])
        conn.commit()
        updated = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        return _serialize_loan(conn, updated)


@app.post("/api/loans/{loan_code}/repay")
def repay_loan(
    loan_code: str,
    payload: RepaymentRequest,
    user: Dict[str, Any] = Depends(require_roles("farmer", "bank")),
):
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Loan not found.")
        if user["role"] == "farmer" and row["farmer_id"] != int(user["sub"]):
            raise HTTPException(status_code=403, detail="Unauthorized.")
        if row["status"] != "Approved" or row["outstanding_balance"] <= 0:
            raise HTTPException(status_code=400, detail="Loan has no active balance due.")

        bal_before = float(row["outstanding_balance"])
        applied = min(float(payload.amount), bal_before)
        bal_after = round(max(0.0, bal_before - applied), 2)
        closed = bal_after == 0
        now = _now_iso()

        ev = ledger.record_repayment(conn, loan_code, applied, closed, payload.note.strip(), user["email"])
        conn.execute(
            """
            INSERT INTO repayments (loan_code, amount, source, balance_before, balance_after, note, tx_hash, created_at)
            VALUES (?, ?, 'Farmer Repayment', ?, ?, ?, ?, ?)
            """,
            (loan_code, applied, bal_before, bal_after, payload.note.strip(), ev["tx_hash"], now),
        )
        conn.execute(
            """
            UPDATE loans
            SET outstanding_balance = ?, status = ?,
                needs_bank_review = CASE WHEN ? = 1 THEN 0 ELSE needs_bank_review END,
                review_status = CASE WHEN ? = 1 THEN 'Resolved' ELSE review_status END,
                updated_at = ?
            WHERE loan_code = ?
            """,
            (bal_after, "Closed" if closed else "Approved", 1 if closed else 0, 1 if closed else 0, now, loan_code),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (loan_code,)).fetchone()
        return _serialize_loan(conn, updated)


@app.get("/api/policies")
def list_policies(user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        if user["role"] == "farmer":
            rows = conn.execute(
                """
                SELECT p.*, l.outstanding_balance, l.loan_amount, l.status AS loan_status,
                       l.crop_type, u.name AS farmer_name
                FROM policies p
                JOIN loans l ON l.loan_code = p.loan_code
                JOIN users u ON u.id = p.farmer_id
                WHERE p.farmer_id = ?
                ORDER BY p.id DESC
                """,
                (int(user["sub"]),),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT p.*, l.outstanding_balance, l.loan_amount, l.status AS loan_status,
                       l.crop_type, u.name AS farmer_name
                FROM policies p
                JOIN loans l ON l.loan_code = p.loan_code
                JOIN users u ON u.id = p.farmer_id
                ORDER BY p.id DESC
                """
            ).fetchall()
        return [
            {**dict(r), "active": bool(r["active"]), "payout_executed": bool(r["payout_executed"])}
            for r in rows
        ]


@app.get("/api/weather/readings")
def get_weather_readings():
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM weather_readings ORDER BY id DESC LIMIT 30").fetchall()
        return [dict(r) for r in rows]


def _execute_single_payout(conn: sqlite3.Connection, policy_code: str, observed_mm: float, actor: str) -> Dict[str, Any]:
    pol = conn.execute("SELECT * FROM policies WHERE policy_code = ?", (policy_code,)).fetchone()
    if not pol:
        raise HTTPException(status_code=404, detail="Policy not found.")
    if pol["payout_executed"]:
        raise HTTPException(
            status_code=409,
            detail=f"Duplicate payout blocked: Policy {policy_code} has already received a payout for {pol['season']}.",
        )
    loan = conn.execute("SELECT * FROM loans WHERE loan_code = ?", (pol["loan_code"],)).fetchone()
    if not loan or loan["status"] != "Approved":
        raise HTTPException(status_code=400, detail="Associated loan is not disbursed/active.")

    calc = calculate_payout(
        observed_mm=observed_mm,
        threshold_mm=float(pol["rainfall_threshold_mm"]),
        coverage_amount=float(pol["coverage_amount"]),
        outstanding_balance=float(loan["outstanding_balance"]),
    )
    now = _now_iso()

    if not calc["eligible"]:
        conn.execute(
            """
            UPDATE policies
            SET observed_rainfall_mm = ?, eligibility_status = 'Not Eligible',
                eligibility_reason = ?, verified_at = ?
            WHERE policy_code = ?
            """,
            (observed_mm, calc["reason"], now, policy_code),
        )
        return {"policy_code": policy_code, "loan_code": pol["loan_code"], "paid": False, **calc}

    fund = conn.execute("SELECT current_balance FROM insurance_fund WHERE id = 1").fetchone()
    if float(fund["current_balance"]) < calc["calculated_amount"]:
        raise HTTPException(status_code=400, detail="Insufficient balance in demo insurance fund.")

    payout_amt = float(calc["calculated_amount"])
    bal_before = float(loan["outstanding_balance"])
    bal_after = round(max(0.0, bal_before - payout_amt), 2)
    closed = bal_after == 0

    ev = ledger.execute_payout(conn, policy_code, pol["loan_code"], observed_mm, payout_amt, calc["reason"], actor)

    conn.execute(
        """
        UPDATE policies
        SET payout_executed = 1, payout_amount = ?, observed_rainfall_mm = ?,
            eligibility_status = 'Paid Out', eligibility_reason = ?, verified_at = ?
        WHERE policy_code = ?
        """,
        (payout_amt, observed_mm, calc["reason"], now, policy_code),
    )
    conn.execute(
        """
        INSERT INTO payouts (policy_code, loan_code, observed_rainfall_mm, threshold_mm, shortfall_pct, amount, balance_before, balance_after, tx_hash, executed_by, executed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            policy_code,
            pol["loan_code"],
            observed_mm,
            pol["rainfall_threshold_mm"],
            calc["shortfall_pct"],
            payout_amt,
            bal_before,
            bal_after,
            ev["tx_hash"],
            actor,
            now,
        ),
    )
    conn.execute(
        """
        INSERT INTO repayments (loan_code, amount, source, balance_before, balance_after, note, tx_hash, created_at)
        VALUES (?, ?, 'Insurance Payout', ?, ?, ?, ?, ?)
        """,
        (pol["loan_code"], payout_amt, bal_before, bal_after, f"Weather-triggered payout ({policy_code})", ev["tx_hash"], now),
    )
    conn.execute(
        "UPDATE insurance_fund SET current_balance = current_balance - ?, total_paid_out = total_paid_out + ?, updated_at = ? WHERE id = 1",
        (payout_amt, payout_amt, now),
    )
    needs_review = 0 if closed else 1
    review_note = (
        f"Insurance paid ₹{payout_amt:,.0f}; ₹{bal_after:,.0f} shortfall remains for bank review."
        if needs_review
        else "Loan fully repaid by insurance payout and closed."
    )
    conn.execute(
        """
        UPDATE loans
        SET outstanding_balance = ?, status = ?, needs_bank_review = ?,
            review_status = ?, review_note = ?, updated_at = ?
        WHERE loan_code = ?
        """,
        (
            bal_after,
            "Closed" if closed else "Approved",
            needs_review,
            "Pending Review" if needs_review else "Resolved",
            review_note,
            now,
            pol["loan_code"],
        ),
    )

    return {
        "policy_code": policy_code,
        "loan_code": pol["loan_code"],
        "paid": True,
        "payout_amount": payout_amt,
        "balance_before": bal_before,
        "balance_after": bal_after,
        "loan_closed": closed,
        "tx_hash": ev["tx_hash"],
        "chain_mode": ev["chain_mode"],
        **calc,
    }


@app.post("/api/weather/verify")
def verify_regional_weather(
    payload: WeatherVerifyRequest,
    user: Dict[str, Any] = Depends(require_roles("insurance")),
):
    base = get_baseline(payload.region, payload.season)
    if payload.scenario == "custom":
        if payload.custom_rainfall_mm is None:
            raise HTTPException(status_code=400, detail="Custom rainfall reading (mm) is required.")
        actual_mm = round(float(payload.custom_rainfall_mm), 1)
        deficit_pct = round(max(0.0, (base.historical_avg_mm - actual_mm) / base.historical_avg_mm * 100.0), 1)
        severity = classify_severity(actual_mm, base.historical_avg_mm, base.default_threshold_mm)
        reading = {
            "region": payload.region,
            "season": payload.season,
            "station_id": base.station_id,
            "historical_avg_mm": base.historical_avg_mm,
            "default_threshold_mm": base.default_threshold_mm,
            "actual_mm": actual_mm,
            "deficit_pct": deficit_pct,
            "severity": severity,
            "scenario": "custom",
            "source": "Manual Oracle Test Reading (Hackathon Simulator)",
        }
    else:
        reading = simulate_rainfall(payload.region, payload.season, payload.scenario)

    now = _now_iso()
    results: List[Dict[str, Any]] = []
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO weather_readings (region, season, station_id, historical_avg_mm, threshold_mm, actual_mm, deficit_pct, severity, scenario, source, recorded_by, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                reading["region"],
                reading["season"],
                reading["station_id"],
                reading["historical_avg_mm"],
                reading["default_threshold_mm"],
                reading["actual_mm"],
                reading["deficit_pct"],
                reading["severity"],
                reading["scenario"],
                reading["source"],
                user["email"],
                now,
            ),
        )

        # Evaluate all insured policies for this region + season
        policies = conn.execute(
            """
            SELECT p.*, l.outstanding_balance, l.status AS loan_status
            FROM policies p
            JOIN loans l ON l.loan_code = p.loan_code
            WHERE p.region = ? AND p.season = ?
            """,
            (payload.region, payload.season),
        ).fetchall()

        for pol in policies:
            if pol["payout_executed"]:
                results.append(
                    {
                        "policy_code": pol["policy_code"],
                        "loan_code": pol["loan_code"],
                        "eligible": False,
                        "paid": False,
                        "blocked_duplicate": True,
                        "reason": "Duplicate payout blocked — policy already paid out this season.",
                        "calculated_amount": 0.0,
                    }
                )
                continue

            calc = calculate_payout(
                observed_mm=reading["actual_mm"],
                threshold_mm=float(pol["rainfall_threshold_mm"]),
                coverage_amount=float(pol["coverage_amount"]),
                outstanding_balance=float(pol["outstanding_balance"]),
            )
            if payload.auto_execute_payouts and calc["eligible"] and pol["loan_status"] == "Approved":
                res = _execute_single_payout(conn, pol["policy_code"], reading["actual_mm"], user["email"])
                results.append(res)
            else:
                new_status = "Eligible — Ready for Payout" if calc["eligible"] else "Not Eligible"
                conn.execute(
                    """
                    UPDATE policies
                    SET observed_rainfall_mm = ?, eligibility_status = ?,
                        eligibility_reason = ?, verified_at = ?
                    WHERE policy_code = ?
                    """,
                    (reading["actual_mm"], new_status, calc["reason"], now, pol["policy_code"]),
                )
                results.append({"policy_code": pol["policy_code"], "loan_code": pol["loan_code"], "paid": False, **calc})

        # Flag uninsured approved loans in deficit regions for bank review
        if reading["actual_mm"] < base.default_threshold_mm:
            conn.execute(
                """
                UPDATE loans
                SET needs_bank_review = 1,
                    review_status = CASE WHEN review_status = 'None' THEN 'Pending Review' ELSE review_status END,
                    review_note = CASE
                        WHEN review_note = '' THEN ?
                        ELSE review_note
                    END,
                    updated_at = ?
                WHERE region = ? AND season = ? AND insured = 0 AND status = 'Approved' AND outstanding_balance > 0
                """,
                (
                    f"Uninsured loan in {reading['severity']} zone ({reading['actual_mm']} mm vs {base.default_threshold_mm} mm threshold). Bank review needed.",
                    now,
                    payload.region,
                    payload.season,
                ),
            )

        conn.commit()

    return {"reading": reading, "policy_evaluations": results}


@app.post("/api/policies/{policy_code}/payout")
def trigger_policy_payout(
    policy_code: str,
    payload: PayoutRequest,
    user: Dict[str, Any] = Depends(require_roles("insurance")),
):
    with get_conn() as conn:
        result = _execute_single_payout(conn, policy_code, payload.observed_rainfall_mm, user["email"])
        conn.commit()
        return result


@app.post("/api/fund/topup")
def topup_fund(payload: FundTopUpRequest, user: Dict[str, Any] = Depends(require_roles("insurance"))):
    with get_conn() as conn:
        now = _now_iso()
        conn.execute(
            "UPDATE insurance_fund SET current_balance = current_balance + ?, updated_at = ? WHERE id = 1",
            (payload.amount, now),
        )
        ledger.record_generic(conn, "FUND", "POOL_TOPPED_UP", payload.amount, "Demo insurance corpus top-up", user["email"])
        conn.commit()
        fund = conn.execute("SELECT * FROM insurance_fund WHERE id = 1").fetchone()
        return dict(fund)


# ---------------------------------------------------------------------------
# Summary, Payouts & Audit Ledger
# ---------------------------------------------------------------------------

@app.get("/api/dashboard/summary")
def dashboard_summary(user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        loans = conn.execute("SELECT * FROM loans").fetchall()
        fund = conn.execute("SELECT * FROM insurance_fund WHERE id = 1").fetchone()
        payout_count = conn.execute("SELECT COUNT(*) FROM payouts").fetchone()[0]
        policy_rows = conn.execute("SELECT * FROM policies").fetchall()
        ledger_count = conn.execute("SELECT COUNT(*) FROM ledger_events").fetchone()[0]

        risk_dist = {"Low": 0, "Medium": 0, "High": 0}
        status_dist = {"Pending": 0, "Approved": 0, "Hold": 0, "Rejected": 0, "Closed": 0}
        for l in loans:
            risk_dist[l["risk_tier"]] = risk_dist.get(l["risk_tier"], 0) + 1
            status_dist[l["status"]] = status_dist.get(l["status"], 0) + 1

        total_disbursed = sum(float(l["disbursed_amount"]) for l in loans)
        total_outstanding = sum(float(l["outstanding_balance"]) for l in loans)
        active_insured = sum(1 for p in policy_rows if p["active"])
        reserved_liability = sum(float(p["coverage_amount"]) for p in policy_rows if p["active"] and not p["payout_executed"])
        needs_review_count = sum(1 for l in loans if l["needs_bank_review"] and l["status"] == "Approved")

        return {
            "total_loans": len(loans),
            "total_disbursed": total_disbursed,
            "total_outstanding": total_outstanding,
            "total_repaid": round(max(0.0, total_disbursed - total_outstanding), 2),
            "risk_distribution": risk_dist,
            "status_distribution": status_dist,
            "needs_review_count": needs_review_count,
            "active_policies": active_insured,
            "reserved_liability": reserved_liability,
            "payout_count": payout_count,
            "ledger_event_count": ledger_count,
            "insurance_fund": dict(fund) if fund else None,
            "blockchain": ledger.status(),
        }


@app.get("/api/payouts")
def list_payouts(user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT py.*, p.region, p.season, u.name AS farmer_name
            FROM payouts py
            JOIN policies p ON p.policy_code = py.policy_code
            JOIN users u ON u.id = p.farmer_id
            ORDER BY py.id DESC
            """
        ).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/ledger")
def get_ledger(user: Dict[str, Any] = Depends(get_current_user)):
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM ledger_events ORDER BY id DESC LIMIT 120").fetchall()
        return {"blockchain": ledger.status(), "events": [dict(r) for r in rows]}
