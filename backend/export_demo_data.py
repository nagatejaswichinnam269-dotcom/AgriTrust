"""Export real Scikit-learn + SHAP seeded state to frontend/src/data/demoSeed.json for GitHub Pages static preview."""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from db import INSURANCE_PLANS, get_conn, init_schema, seed_if_empty
from blockchain_client import LedgerClient
from main import _serialize_loan, risk_engine
from weather.rainfall_service import ALL_REGIONS, ALL_SEASONS, list_region_baselines
from ml.train_model import CROP_RISK_MAP, IRRIGATION_MAP, REGION_VOLATILITY_MAP

OUT_FILE = Path(__file__).resolve().parent.parent / "frontend" / "src" / "data" / "demoSeed.json"


def main() -> None:
    ledger = LedgerClient()
    with get_conn() as conn:
        init_schema(conn)
        seed_if_empty(conn, risk_engine, ledger)
        loans = [_serialize_loan(conn, r) for r in conn.execute("SELECT * FROM loans ORDER BY id DESC").fetchall()]
        fund = dict(conn.execute("SELECT * FROM insurance_fund WHERE id = 1").fetchone())
        weather = [dict(r) for r in conn.execute("SELECT * FROM weather_readings ORDER BY id DESC").fetchall()]
        payouts = [
            dict(r)
            for r in conn.execute(
                """
                SELECT py.*, p.region, p.season, u.name AS farmer_name
                FROM payouts py
                JOIN policies p ON p.policy_code = py.policy_code
                JOIN users u ON u.id = p.farmer_id
                ORDER BY py.id DESC
                """
            ).fetchall()
        ]
        events = [dict(r) for r in conn.execute("SELECT * FROM ledger_events ORDER BY id DESC").fetchall()]
        users = [
            dict(r)
            for r in conn.execute("SELECT id, name, email, role, region, phone FROM users").fetchall()
        ]

    payload = {
        "users": users,
        "loans": loans,
        "insurance_fund": fund,
        "weather_readings": weather,
        "payouts": payouts,
        "ledger_events": events,
        "meta": {
            "crops": list(CROP_RISK_MAP.keys()),
            "regions": ALL_REGIONS,
            "seasons": ALL_SEASONS,
            "irrigation_types": list(IRRIGATION_MAP.keys()),
            "crop_risk_map": CROP_RISK_MAP,
            "irrigation_map": IRRIGATION_MAP,
            "region_volatility_map": REGION_VOLATILITY_MAP,
            "insurance_plans": INSURANCE_PLANS,
            "region_baselines": list_region_baselines(),
            "model_metrics": risk_engine.meta,
        },
    }
    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(payload, indent=2))
    print(f"Exported real ML/SHAP seed data to {OUT_FILE} ({OUT_FILE.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
