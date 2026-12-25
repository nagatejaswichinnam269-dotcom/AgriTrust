"""Real-time loan risk scoring and SHAP explainability engine for AgriTrust."""

from __future__ import annotations

import json
from typing import Any, Dict, List

import joblib
import numpy as np
import pandas as pd

from .train_model import (
    CROP_RISK_MAP,
    EXPLAINER_PATH,
    FEATURE_COLUMNS,
    FEATURE_LABELS,
    IRRIGATION_MAP,
    META_PATH,
    MODEL_PATH,
    REGION_VOLATILITY_MAP,
    train_and_save,
)


class RiskEngine:
    def __init__(self) -> None:
        if not MODEL_PATH.exists() or not EXPLAINER_PATH.exists() or not META_PATH.exists():
            self.model, self.explainer, self.meta = train_and_save()
        else:
            self.model = joblib.load(MODEL_PATH)
            self.explainer = joblib.load(EXPLAINER_PATH)
            self.meta = json.loads(META_PATH.read_text())

    def _build_features(self, application: Dict[str, Any]) -> pd.DataFrame:
        land_acres = float(application["land_acres"])
        annual_income = float(application["annual_income"])
        existing_debt = float(application["existing_debt"])
        loan_amount = float(application["loan_amount"])
        irrigation = str(application["irrigation_type"])
        crop = str(application["crop_type"])
        region = str(application["region"])
        credit_score = float(application.get("repayment_score", 680))

        annual_income_lakhs = max(annual_income / 100000.0, 0.2)
        existing_debt_lakhs = max(existing_debt / 100000.0, 0.0)
        loan_amount_lakhs = max(loan_amount / 100000.0, 0.1)

        row = {
            "loan_to_income_ratio": round(loan_amount_lakhs / annual_income_lakhs, 3),
            "debt_to_income_ratio": round(existing_debt_lakhs / annual_income_lakhs, 3),
            "land_acres": round(land_acres, 2),
            "annual_income_lakhs": round(annual_income_lakhs, 2),
            "existing_debt_lakhs": round(existing_debt_lakhs, 2),
            "loan_amount_lakhs": round(loan_amount_lakhs, 2),
            "irrigation_risk_code": IRRIGATION_MAP.get(irrigation, 2),
            "crop_volatility_index": CROP_RISK_MAP.get(crop, 0.48),
            "region_rainfall_risk": REGION_VOLATILITY_MAP.get(region, 0.50),
            "historical_repayment_score": round(credit_score, 0),
        }
        return pd.DataFrame([row], columns=FEATURE_COLUMNS)

    def _format_feature_value(self, col: str, val: float, app: Dict[str, Any]) -> str:
        if col == "loan_to_income_ratio":
            return f"{val:.2f}x"
        if col == "debt_to_income_ratio":
            return f"{val * 100:.0f}%"
        if col == "land_acres":
            return f"{val:.1f} acres"
        if col in ("annual_income_lakhs", "existing_debt_lakhs", "loan_amount_lakhs"):
            return f"₹{val:.2f}L"
        if col == "irrigation_risk_code":
            return str(app["irrigation_type"])
        if col == "crop_volatility_index":
            return f"{app['crop_type']} ({val:.2f})"
        if col == "region_rainfall_risk":
            return f"{app['region']} ({val:.2f})"
        if col == "historical_repayment_score":
            return f"{int(val)} / 900"
        return str(val)

    def assess(self, application: Dict[str, Any]) -> Dict[str, Any]:
        X = self._build_features(application)
        proba = float(self.model.predict_proba(X)[0][1])
        risk_score = round(proba * 100.0, 1)

        if risk_score < 36.0:
            risk_tier = "Low"
            recommendation = "Strong repayment capacity. Suitable for standard approval."
        elif risk_score < 64.0:
            risk_tier = "Medium"
            recommendation = "Moderate risk drivers present. Recommend approval with weather insurance."
        else:
            risk_tier = "High"
            recommendation = "Elevated default probability. Bank officer review, collateral, or insurance advised."

        # SHAP values for positive class (default = 1)
        raw_shap = self.explainer.shap_values(X)
        if isinstance(raw_shap, list):
            class_shap = np.array(raw_shap[1])[0]
            base_val = float(self.explainer.expected_value[1])
        else:
            arr = np.array(raw_shap)
            if arr.ndim == 3:
                class_shap = arr[0, :, 1]
                base_val = float(np.array(self.explainer.expected_value)[1])
            else:
                class_shap = arr[0]
                base_val = float(np.array(self.explainer.expected_value).reshape(-1)[0])

        contributions: List[Dict[str, Any]] = []
        for idx, col in enumerate(FEATURE_COLUMNS):
            val = float(X.iloc[0][col])
            impact = float(class_shap[idx]) * 100.0  # in percentage-point risk shift
            direction = "increases_risk" if impact >= 0 else "reduces_risk"
            contributions.append(
                {
                    "feature": col,
                    "label": FEATURE_LABELS[col],
                    "raw_value": val,
                    "display_value": self._format_feature_value(col, val, application),
                    "shap_value": round(impact, 2),
                    "direction": direction,
                    "reason": self._plain_reason(col, val, impact, application),
                }
            )

        contributions.sort(key=lambda c: abs(c["shap_value"]), reverse=True)
        top_risk_factors = [c for c in contributions if c["shap_value"] > 0][:3]
        top_protective_factors = [c for c in contributions if c["shap_value"] < 0][:3]

        summary_points = [c["reason"] for c in contributions[:4]]

        return {
            "risk_score": risk_score,
            "risk_probability": round(proba, 4),
            "risk_tier": risk_tier,
            "base_risk_score": round(base_val * 100.0, 1),
            "recommendation": recommendation,
            "model_type": self.meta["model_type"],
            "xai_engine": self.meta["xai_engine"],
            "contributions": contributions,
            "top_risk_factors": top_risk_factors,
            "top_protective_factors": top_protective_factors,
            "summary_points": summary_points,
        }

    def _plain_reason(self, col: str, val: float, impact: float, app: Dict[str, Any]) -> str:
        sign = "raises" if impact >= 0 else "lowers"
        pts = abs(impact)
        if col == "debt_to_income_ratio":
            return f"Existing debt equals {val * 100:.0f}% of annual income, which {sign} risk by {pts:.1f} pts."
        if col == "loan_to_income_ratio":
            return f"Requested loan is {val:.2f}x annual farm income, which {sign} risk by {pts:.1f} pts."
        if col == "irrigation_risk_code":
            return f"{app['irrigation_type']} irrigation profile {sign} rainfall exposure risk by {pts:.1f} pts."
        if col == "crop_volatility_index":
            return f"{app['crop_type']} price/yield volatility {sign} risk by {pts:.1f} pts."
        if col == "region_rainfall_risk":
            return f"{app['region']} historical rainfall variability {sign} risk by {pts:.1f} pts."
        if col == "historical_repayment_score":
            return f"Repayment history score of {int(val)} {sign} risk by {pts:.1f} pts."
        if col == "land_acres":
            return f"Cultivated area of {val:.1f} acres {sign} operational risk by {pts:.1f} pts."
        if col == "annual_income_lakhs":
            return f"Annual farm income of ₹{val:.2f}L {sign} repayment risk by {pts:.1f} pts."
        if col == "existing_debt_lakhs":
            return f"Outstanding prior debt of ₹{val:.2f}L {sign} risk by {pts:.1f} pts."
        return f"Requested principal of ₹{val:.2f}L {sign} risk by {pts:.1f} pts."
