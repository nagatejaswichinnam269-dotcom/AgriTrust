"""End-to-end API tests covering AgriTrust complete workflow."""

from fastapi.testclient import TestClient
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from main import app

client = TestClient(app)


def login(email: str, password: str) -> dict:
    r = client.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_meta():
    r = client.get("/api/health")
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "ok"
    assert "SHAP" in data["xai_engine"]

    m = client.get("/api/meta")
    assert m.status_code == 200
    assert m.json()["model_metrics"]["roc_auc"] > 0.70


def test_full_workflow_and_duplicate_payout_block():
    farmer_hdr = login("farmer@agritrust.demo", "farmer123")
    bank_hdr = login("bank@agritrust.demo", "bank123")
    ins_hdr = login("insurance@agritrust.demo", "insure123")

    # 1. Farmer submits a new crop loan application -> ML + SHAP runs live
    app_payload = {
        "crop_type": "Cotton",
        "region": "Gujarat",
        "season": "Kharif 2026",
        "land_acres": 4.0,
        "annual_income": 300000,
        "existing_debt": 60000,
        "irrigation_type": "Rainfed",
        "repayment_score": 685,
        "loan_amount": 100000,
        "wants_insurance": True,
        "coverage_plan": "standard",
    }
    created = client.post("/api/loans", json=app_payload, headers=farmer_hdr)
    assert created.status_code == 201, created.text
    loan = created.json()
    loan_code = loan["loan_code"]
    assert loan["risk_tier"] in ("Low", "Medium", "High")
    assert len(loan["xai"]["contributions"]) == 10

    # 2. Farmer cannot approve their own loan
    forbidden = client.post(
        f"/api/loans/{loan_code}/decision",
        json={"decision": "Approved", "reason": "Self approve"},
        headers=farmer_hdr,
    )
    assert forbidden.status_code == 403

    # 3. Bank approves & disburses loan with insurance policy activated
    approved = client.post(
        f"/api/loans/{loan_code}/decision",
        json={"decision": "Approved", "reason": "Approved with drought insurance", "activate_insurance": True},
        headers=bank_hdr,
    )
    assert approved.status_code == 200, approved.text
    loan_after = approved.json()
    assert loan_after["status"] == "Approved"
    assert loan_after["outstanding_balance"] == 100000
    assert loan_after["policy"] is not None
    policy_code = loan_after["policy"]["policy_code"]

    # 4. High rainfall -> NOT eligible
    not_elig = client.post(
        f"/api/policies/{policy_code}/payout",
        json={"observed_rainfall_mm": 620.0},
        headers=ins_hdr,
    )
    assert not_elig.status_code == 200
    assert not_elig.json()["paid"] is False

    # 5. Severe drought rainfall -> eligible payout reduces balance
    paid = client.post(
        f"/api/policies/{policy_code}/payout",
        json={"observed_rainfall_mm": 250.0},
        headers=ins_hdr,
    )
    assert paid.status_code == 200, paid.text
    payout_res = paid.json()
    assert payout_res["paid"] is True
    assert payout_res["payout_amount"] == 60000.0
    assert payout_res["balance_after"] == 40000.0

    # 6. Duplicate payout MUST be blocked (HTTP 409)
    dup = client.post(
        f"/api/policies/{policy_code}/payout",
        json={"observed_rainfall_mm": 220.0},
        headers=ins_hdr,
    )
    assert dup.status_code == 409

    # 7. Bank logs review on remaining shortfall
    rev = client.post(
        f"/api/loans/{loan_code}/review",
        json={"action": "Extended Tenure", "note": "Remaining ₹40k extended by 1 harvest cycle."},
        headers=bank_hdr,
    )
    assert rev.status_code == 200
    assert rev.json()["review_status"] == "Extended Tenure"

    # 8. Farmer repays remaining ₹40,000 -> loan closes automatically
    rep = client.post(
        f"/api/loans/{loan_code}/repay",
        json={"amount": 40000, "note": "Final harvest payment"},
        headers=farmer_hdr,
    )
    assert rep.status_code == 200
    assert rep.json()["outstanding_balance"] == 0.0
    assert rep.json()["status"] == "Closed"
