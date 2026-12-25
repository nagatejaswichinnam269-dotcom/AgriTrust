# AgriTrust

**Explainable AI-Based Farmer Loan Risk Assessment and Weather-Triggered Insurance Platform**

AgriTrust is a transparent agricultural lending and parametric crop insurance hackathon prototype. It pairs **Scikit-learn + SHAP** Explainable AI risk scoring with bank-led approval controls, simulated regional rainfall verification, automated insurance payouts with strict duplicate-payout prevention, and an auditable **Solidity + Hardhat** ledger.

> **Hackathon Notice:** Uses synthetic loan data, simulated IMD-style rainfall readings, and a demo insurance fund. No real money is transferred, and final loan approval always remains with the bank officer.

---

## Complete Workflow

```text
Farmer Registration & Login
        │
        ▼
Crop Loan Application (crop, land, income, debt, irrigation, loan amount, optional insurance)
        │
        ▼
Explainable AI Risk Assessment (Scikit-learn RandomForest + SHAP TreeExplainer)
  └─ Low / Medium / High risk score + per-feature positive & negative reasons
        │
        ▼
Bank Officer Reviews Application
  ├─ Hold / Reject (reason recorded & audited)
  └─ Approve & Disburse (optional weather insurance policy activated)
        │
        ▼
Seasonal Rainfall Verification (Simulated Weather Oracle vs. Policy Threshold)
  ├─ Eligible (below threshold) → Demo fund pays bank; loan balance reduces; duplicate payout locked
  └─ Not eligible (met threshold) → No payout; balance remains
        │
        ▼
Updated Balance, Repayment & Auditable Transaction History
  ├─ Fully repaid (₹0 balance) → Loan automatically closed
  └─ Shortfall or uninsured loan → Flagged for Bank Review Queue
```

---

## Project Architecture & Technologies

| Layer | Technology | Path |
| --- | --- | --- |
| **Frontend** | React 19, Vite, Vanilla CSS, Recharts, Lucide Icons (Mobile + Laptop responsive) | `frontend/` |
| **Backend API** | Python FastAPI, Pydantic, PBKDF2 + HMAC-SHA256 Auth | `backend/main.py` |
| **ML + XAI** | Scikit-learn `RandomForestClassifier`, SHAP `TreeExplainer` (2,400 synthetic rows) | `backend/ml/` |
| **Database** | SQLite (users, loans, SHAP explanations, policies, readings, payouts, reviews, ledger) | `backend/db.py` |
| **Weather Module** | Simulated regional & seasonal rainfall oracle + tiered payout calculator | `backend/weather/rainfall_service.py` |
| **Blockchain** | Solidity `^0.8.20` (`AgriTrustLedger.sol`), Hardhat, Web3.py adapter | `blockchain/` |

---

## Demo Accounts

| Role | Email | Password | What you can do |
| --- | --- | --- | --- |
| **Farmer** | `farmer@agritrust.demo` | `farmer123` | Apply for crop loans, preview live SHAP risk reasons, choose insurance, repay loans |
| **Bank Officer** | `bank@agritrust.demo` | `bank123` | Filter loan queue, inspect SHAP drivers, Approve/Hold/Reject with reason, review shortfalls |
| **Insurance Admin** | `insurance@agritrust.demo` | `insure123` | Manage demo fund, simulate rainfall, trigger payouts, test duplicate-payout lock |

---

## Shareable Public Link (GitHub Pages — Mobile & Laptop Friendly)

This repository includes `.github/workflows/deploy-pages.yml` so anyone can open AgriTrust on their **mobile phone or laptop** directly from a GitHub URL:

1. Push this repo to GitHub on branch `main`.
2. In your GitHub repo go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. Wait ~1 minute for the workflow to finish. Your live shareable URL will be:
   `https://<your-github-username>.github.io/<repo-name>/`

> **How it works statically:** When hosted on GitHub Pages without a separate backend URL, the React app automatically switches to **GitHub Demo Mode** (clearly badged in the top bar), powered by real pre-exported Scikit-learn + SHAP outputs (`frontend/src/data/demoSeed.json`) with browser persistence and a Reset button. To connect GitHub Pages to a deployed live FastAPI server (e.g., via `render.yaml`), add a repository variable `VITE_API_URL` in **Settings → Secrets and variables → Actions → Variables**.

---

## Running Locally (Full Stack + Hardhat Blockchain)

### Quickstart (One Command)
```bash
chmod +x start-local.sh
./start-local.sh
```

### Run Services Separately

1. **Solidity Smart Contract Tests (Hardhat)**
   ```bash
   cd blockchain
   npm install
   npx hardhat test
   ```
   Optional live local chain:
   ```bash
   npx hardhat node
   # In a second terminal:
   npx hardhat run scripts/deploy.js --network localhost
   ```

2. **FastAPI Backend + ML/SHAP + SQLite**
   ```bash
   cd backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   python ml/train_model.py        # trains RandomForest + SHAP explainer
   pytest -v tests/test_api.py   # verifies end-to-end API workflow
   uvicorn main:app --reload --port 8000
   ```
   Interactive Swagger API docs: `http://localhost:8000/docs`

3. **React Frontend**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open `http://localhost:5173`.
