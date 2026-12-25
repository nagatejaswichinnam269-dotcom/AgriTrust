"""
Train the AgriTrust Scikit-learn credit risk model and prepare SHAP TreeExplainer.
Generates a realistic synthetic agricultural loan dataset (2,400 records) reflecting
Indian crop economics, irrigation risk, debt burden, and regional rainfall volatility.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, Tuple

import joblib
import numpy as np
import pandas as pd
import shap
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, roc_auc_score
from sklearn.model_selection import train_test_split

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
MODEL_PATH = ARTIFACT_DIR / "risk_model.joblib"
EXPLAINER_PATH = ARTIFACT_DIR / "shap_explainer.joblib"
META_PATH = ARTIFACT_DIR / "model_meta.json"

CROP_RISK_MAP: Dict[str, float] = {
    "Wheat": 0.18,
    "Rice": 0.34,
    "Pulses": 0.42,
    "Maize": 0.45,
    "Groundnut": 0.48,
    "Cotton": 0.62,
    "Sugarcane": 0.50,
}

IRRIGATION_MAP: Dict[str, int] = {
    "Drip / Sprinkler": 0,
    "Canal": 1,
    "Borewell": 2,
    "Rainfed": 3,
}

REGION_VOLATILITY_MAP: Dict[str, float] = {
    "Punjab": 0.22,
    "Uttar Pradesh": 0.34,
    "Tamil Nadu": 0.46,
    "Andhra Pradesh": 0.48,
    "Madhya Pradesh": 0.52,
    "Karnataka": 0.56,
    "Gujarat": 0.60,
    "Maharashtra": 0.68,
}

FEATURE_COLUMNS = [
    "loan_to_income_ratio",
    "debt_to_income_ratio",
    "land_acres",
    "annual_income_lakhs",
    "existing_debt_lakhs",
    "loan_amount_lakhs",
    "irrigation_risk_code",
    "crop_volatility_index",
    "region_rainfall_risk",
    "historical_repayment_score",
]

FEATURE_LABELS = {
    "loan_to_income_ratio": "Loan-to-Income Ratio",
    "debt_to_income_ratio": "Existing Debt-to-Income Ratio",
    "land_acres": "Cultivated Land Size (acres)",
    "annual_income_lakhs": "Annual Farm Income (₹ Lakhs)",
    "existing_debt_lakhs": "Existing Debt (₹ Lakhs)",
    "loan_amount_lakhs": "Requested Loan Amount (₹ Lakhs)",
    "irrigation_risk_code": "Irrigation Dependency",
    "crop_volatility_index": "Crop Revenue Volatility",
    "region_rainfall_risk": "Regional Rainfall Volatility",
    "historical_repayment_score": "Credit / Repayment Score",
}


def generate_synthetic_dataset(n_samples: int = 2400, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    land_acres = np.clip(rng.lognormal(mean=1.45, sigma=0.65, size=n_samples), 0.75, 25.0)
    annual_income_lakhs = np.clip(
        land_acres * rng.uniform(0.32, 0.95, size=n_samples) + rng.normal(0.8, 0.4, size=n_samples),
        0.7,
        22.0,
    )
    existing_debt_lakhs = np.clip(
        annual_income_lakhs * rng.beta(1.6, 3.2, size=n_samples) * 1.4,
        0.0,
        18.0,
    )
    loan_amount_lakhs = np.clip(
        annual_income_lakhs * rng.uniform(0.18, 1.35, size=n_samples),
        0.25,
        14.0,
    )

    irrigation_risk_code = rng.choice([0, 1, 2, 3], size=n_samples, p=[0.20, 0.24, 0.26, 0.30])
    crop_volatility_index = rng.choice(list(CROP_RISK_MAP.values()), size=n_samples)
    region_rainfall_risk = rng.choice(list(REGION_VOLATILITY_MAP.values()), size=n_samples)
    historical_repayment_score = np.clip(rng.normal(690, 95, size=n_samples), 380, 880)

    loan_to_income_ratio = loan_amount_lakhs / np.maximum(annual_income_lakhs, 0.2)
    debt_to_income_ratio = existing_debt_lakhs / np.maximum(annual_income_lakhs, 0.2)

    # Underlying risk log-odds reflecting real-world agri-credit drivers
    logit = (
        -2.2
        + 1.65 * (loan_to_income_ratio - 0.55)
        + 2.15 * (debt_to_income_ratio - 0.35)
        + 0.62 * (irrigation_risk_code - 1.2)
        + 1.85 * (crop_volatility_index - 0.42)
        + 1.60 * (region_rainfall_risk - 0.45)
        - 0.0095 * (historical_repayment_score - 660)
        - 0.075 * (land_acres - 4.5)
        + rng.normal(0, 0.42, size=n_samples)
    )
    prob = 1.0 / (1.0 + np.exp(-logit))
    defaulted = rng.binomial(1, prob)

    df = pd.DataFrame(
        {
            "loan_to_income_ratio": np.round(loan_to_income_ratio, 3),
            "debt_to_income_ratio": np.round(debt_to_income_ratio, 3),
            "land_acres": np.round(land_acres, 2),
            "annual_income_lakhs": np.round(annual_income_lakhs, 2),
            "existing_debt_lakhs": np.round(existing_debt_lakhs, 2),
            "loan_amount_lakhs": np.round(loan_amount_lakhs, 2),
            "irrigation_risk_code": irrigation_risk_code,
            "crop_volatility_index": np.round(crop_volatility_index, 2),
            "region_rainfall_risk": np.round(region_rainfall_risk, 2),
            "historical_repayment_score": np.round(historical_repayment_score, 0),
            "defaulted": defaulted,
        }
    )
    return df


def train_and_save() -> Tuple[RandomForestClassifier, shap.TreeExplainer, Dict]:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    df = generate_synthetic_dataset()

    X = df[FEATURE_COLUMNS]
    y = df["defaulted"]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.22, random_state=42, stratify=y
    )

    model = RandomForestClassifier(
        n_estimators=180,
        max_depth=9,
        min_samples_leaf=8,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1,
    )
    model.fit(X_train, y_train)

    y_pred = model.predict(X_test)
    y_proba = model.predict_proba(X_test)[:, 1]
    acc = float(accuracy_score(y_test, y_pred))
    auc = float(roc_auc_score(y_test, y_proba))

    explainer = shap.TreeExplainer(model)

    importances = {
        col: round(float(val), 4)
        for col, val in sorted(
            zip(FEATURE_COLUMNS, model.feature_importances_),
            key=lambda kv: kv[1],
            reverse=True,
        )
    }

    meta = {
        "model_type": "RandomForestClassifier (Scikit-learn)",
        "xai_engine": "SHAP TreeExplainer",
        "training_rows": int(len(df)),
        "test_rows": int(len(X_test)),
        "accuracy": round(acc, 4),
        "roc_auc": round(auc, 4),
        "default_rate": round(float(y.mean()), 4),
        "base_probability": round(float(y_train.mean()), 4),
        "feature_columns": FEATURE_COLUMNS,
        "feature_labels": FEATURE_LABELS,
        "feature_importances": importances,
    }

    joblib.dump(model, MODEL_PATH)
    joblib.dump(explainer, EXPLAINER_PATH)
    META_PATH.write_text(json.dumps(meta, indent=2))

    return model, explainer, meta


if __name__ == "__main__":
    _, _, meta = train_and_save()
    print(json.dumps(meta, indent=2))
