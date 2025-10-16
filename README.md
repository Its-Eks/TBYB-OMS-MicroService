Here’s a clean step-by-step you can run in Postman end-to-end.

Prep
- Base URLs:
  - OMS Backend: http://localhost:3003
  - Trial Microservice: http://localhost:3008
- Headers:
  - Content-Type: application/json
  - Authorization: Bearer <admin JWT> (required on OMS Backend routes except /trials/health)

1) Create customer (OMS)
- POST http://localhost:3003/customers
- Body:
```json
{
  "first_name": "Trial",
  "last_name": "User",
  "email": "trial.user@example.com",
  "phone": "0720000000",
  "address": {
    "street": "1 Test St",
    "city": "Cape Town",
    "state": "WC",
    "postal_code": "8000",
    "country": "ZA"
  },
  "customer_type": "residential"
}
```
- Save customerId from response.

2) Create normal order (OMS)
- POST http://localhost:3003/orders
- Body:
```json
{
  "customerId": "{{customerId}}",
  "orderType": "new_install",
  "priority": "medium",
  "serviceAddress": {
    "street": "1 Test St",
    "city": "Cape Town",
    "state": "WC",
    "postal_code": "8000",
    "country": "ZA"
  },
  "serviceDetails": {
    "serviceType": "internet",
    "bandwidth": "100Mbps",
    "installationType": "professional_install"
  }
}
```
- Save orderId from response.

3) Qualify as TBYB (simulate FNO: no prior install)
- Fiber:
  - POST http://localhost:3003/orders/{{orderId}}/qualify/fiber
- Wireless:
  - POST http://localhost:3003/orders/{{orderId}}/qualify/wireless
- Body:
```json
{ "confirmNoPriorInstallation": true }
```
- Expected: success true, customer.is_trial=true (DB), order.service_details.serviceType="Trial", and trial created in microservice.

4) Verify trial in microservice
- GET http://localhost:3008/api/trials/status/active
- GET http://localhost:3008/api/trials/{{trialId}} (use the id returned in step 3)
- GET http://localhost:3008/api/trials/analytics

5) Record engagement (optional)
- POST http://localhost:3008/api/internal/trials/{{trialId}}/login
- POST http://localhost:3008/api/internal/trials/{{trialId}}/usage
- Body:
```json
{ "dataUsedGB": 1.25 }
```

6) Conversion or cancel (microservice)
- Convert:
  - POST http://localhost:3008/api/trials/{{trialId}}/convert
  - Body: { "planId": "PLAN-001" }
- Cancel:
  - POST http://localhost:3008/api/trials/{{trialId}}/cancel
  - Body: { "reason": "No longer interested" }

7) Verify OMS reflects updates (optional)
- GET http://localhost:3003/orders/{{orderId}}
- GET http://localhost:3003/customers/{{customerId}}

Notes
- /trials/health is public: GET http://localhost:3003/trials/health
- Backend /health may return 503 if a dependency is degraded; proxy still works.

Want me to run a quick smoke via PowerShell one-liners, or are you good to proceed in Postman?



[3 tools called]

- Enabled 30‑minute campaign simulation:
  - Set CAMPAIGN_TEST_MODE=true in TBYB-OMS-MicroService/.env
  - Scheduler runs every 30 minutes and treats “campaign days” as minutes since trial start (7→7min, 14→14min, etc.)

Postman test flow (end to end)
- Base
  - Backend: http://localhost:3003
  - Microservice: http://localhost:3008
  - Headers where applicable: Content-Type: application/json

1) Create customer (Backend)
- POST http://localhost:3003/customers
- Body:
```json
{
  "firstName": "Jane",
  "lastName": "Doe",
  "email": "jane.doe+trial@example.com",
  "phone": "+10000000000",
  "address": { "street": "1 Fiber Way", "city": "Cape Town", "postalCode": "8001" }
}
```
- Save CUSTOMER_ID from response

2) Create order (Backend)
- POST http://localhost:3003/orders
- Body:
```json
{
  "customerId": "{{CUSTOMER_ID}}",
  "orderType": "new_install",
  "priority": "medium",
  "serviceAddress": { "street": "1 Fiber Way", "city": "Cape Town", "postalCode": "8001" },
  "serviceDetails": { "serviceType": "internet", "plan": "starter-50" }
}
```
- Save ORDER_ID

3) Qualify as TBYB (Backend → creates trial in microservice)
- POST http://localhost:3003/orders/{{ORDER_ID}}/qualify/fiber
- Body:
```json
{ "confirmNoPriorInstallation": true }
```

4) Get trial (Backend proxy)
- GET http://localhost:3003/trials/customer/{{CUSTOMER_ID}}
- Save TRIAL_ID

5) Force welcome email (Microservice, optional)
- POST http://localhost:3008/api/internal/trials/{{TRIAL_ID}}/welcome

6) Record usage + login (Microservice)
- POST http://localhost:3008/api/internal/trials/{{TRIAL_ID}}/usage
- Body:
```json
{ "dataUsedGB": 2.5 }
```
- POST http://localhost:3008/api/internal/trials/{{TRIAL_ID}}/login

7) Workflow introspection (Microservice)
- GET http://localhost:3008/api/trials/{{TRIAL_ID}}/workflow
  - Returns currentState and nextStates

8) Observe 30‑minute simulated campaigns (Microservice logs/SMTP)
- Ensure CAMPAIGN_TEST_MODE=true
- Wait 7 minutes → Day-7 email (trial_day7_checkin)
- Wait 14 minutes → Day-14 email (trial_day14_value)
- Wait 21 minutes → Day-21 email (trial_day21_decision)
- Wait 28 minutes → Day-28 email (trial_day28_final)

9) Manual workflow transitions (Microservice)
- Convert:
  - POST http://localhost:3008/api/internal/trials/{{TRIAL_ID}}/transition
  - Body:
```json
{ "action": "convert", "planId": "fiber-premium-200" }
```
- Cancel:
```json
{ "action": "cancel", "reason": "User requested" }
```
- Expire:
```json
{ "action": "expire" }
```

10) Backend effect on conversion
- After convert, order auto-transitions to Activated:
  - GET http://localhost:3003/orders/{{ORDER_ID}} → current_state should be "activated"

11) Template reseed (optional)
- POST http://localhost:3008/api/internal/templates/reseed

Notes
- To see trial approaching expiry automatically, set ENABLE_TRIAL_STATE_ADVANCER=true (optional test cron).
- Turn off SMTP noisy logs with SMTP_DEBUG=false and SMTP_LOGGER=false (already default).

1. Direct Microservice Access (Port 3008)
Base URL: http://localhost:3008
Routes: All microservice routes are available directly
Example: GET http://localhost:3008/api/trials/analytics
2. Through OMS Backend Proxy (Port 3003)
Base URL: http://localhost:3003/trials
Routes: OMS Backend proxies specific trial routes to the microservice
Example: GET http://localhost:3003/trials/analytics
Let me check what routes are currently proxied:
Current Proxy Routes Available
Through OMS Backend (Port 3003):
GET /trials/customer/:customerId - Get trial by customer ID
GET /trials/status/active - Get active trials
GET /trials/status/expiring - Get expiring trials
GET /trials/analytics - Get trial analytics
POST /trials/:id/convert - Convert trial
POST /trials/:id/cancel - Cancel trial
GET /trials/:id - Get trial by ID
GET /trials/health - Health check (public, no auth)



New backend proxy routes added
GET http://localhost:3003/trials/:id/workflow → proxies to microservice workflow
POST http://localhost:3003/trials/:id/transition → proxies convert|cancel|expire
GET http://localhost:3003/trials/order/:orderId/campaigns/summary → shows per-order campaign progress
What to test now in Postman
1) See orders that should be trials (your data shows several with "serviceType": "Trial").
2) Find related trial:
GET http://localhost:3003/trials/customer/{{CUSTOMER_ID}}
Or, if you have TRIAL_ID: GET http://localhost:3003/trials/{{TRIAL_ID}}
3) Check trial workflow:
GET http://localhost:3003/trials/{{TRIAL_ID}}/workflow
4) Campaign progress per order:
GET http://localhost:3003/trials/order/{{ORDER_ID}}/campaigns/summary
5) Transition trial:
POST http://localhost:3003/trials/{{TRIAL_ID}}/transition
Convert: { "action": "convert", "planId": "fiber-premium-200" }
Cancel: { "action": "cancel", "reason": "User requested" }
Expire: { "action": "expire" }
After convert, check order:
GET http://localhost:3003/orders/{{ORDER_ID}} → current_state should be activated.




another latest flow with bugs:

I'll update the simulation endpoint to not fast-track trial orders (it will follow the full installation workflow by default). Then I’ll provide a Postman test plan using only OMS Backend proxy endpoints.

[1 tool called]

I'll adjust the new simulation endpoint to process full install steps for trials, only skipping install on explicit conversion action, then draft the Postman proxy flow.

[1 tool called]

I’m updating the simulation endpoint to run the full installation workflow for trials as well, only skipping installation when a separate conversion action is invoked. Then I’ll provide a concise Postman flow using only the OMS Backend proxy endpoints.

[2 tools called]

- I adjusted `POST /orders/:id/simulate/fiber-provisioning` to always run the full fiber workflow (validated → enriched → fno_submitted → fno_accepted → installation_scheduled → installed → activated) for both trial and non-trial. Skipping installation now only happens when you explicitly convert/activate via the trial transition endpoint.

### Postman test flow (OMS Backend proxy only)
- Base URL: `http://localhost:3003`
- Auth: Use your admin Bearer token
- Headers: `Content-Type: application/json`

1) Create customer
- POST `/customers`
- Body:
```json

{
  "firstName": "Jane",
  "lastName": "Tolo",
  "email": "xolinxiweni@gmail.com",
  "phone": "+10000000000",
  "address": { "street": "1 Fiber Way", "city": "Cape Town", "postalCode": "8001", "state": "Western Cape", "country":"South Africa" }
}
```
- Save `customer.id` as `{{CUSTOMER_ID}}`

2) Create trial order (fiber)
- POST `/orders`
- Body:
```json
{
  "customerId": "edf5f6ce-6dcf-407f-bf8e-66d9a8399b51",
  "orderType": "new_install",
  "priority": "medium",
  "serviceAddress": { "street": "1 Fiber Way", "city": "Cape Town", "postalCode": "8001" },
  "serviceDetails": { "serviceType": "internet", "plan": "starter-50" }
}
```
- Save `order.id` as `{{ORDER_ID}}`

3) Qualify via fiber endpoint (simulated FNO provisioning check + TBYB)
- POST `/orders/{{ORDER_ID}}/qualify/fiber`
- Body:
```json
{
  "fno": "Openserve",
  "desiredPlanId": "fiber-100",
  "supportsTBYB": true,
  "confirmNoPriorInstallation": true,
  "stopAt": "fno_accepted"
}
```
- Expect response containing `{ success: true, message: "Order qualified for TBYB", trial, order, customer }`
- Save `trial.id` as `{{TRIAL_ID}}`

4) Confirm trials proxy health and routes
- GET `/trials/health` → expect 200
- GET `/trials/{{TRIAL_ID}}/workflow` → current state + next transitions

5) Send welcome email (via microservice through proxy)
- POST `/trials/{{TRIAL_ID}}/welcome`
- Expect `{ success: true, message: "Welcome email triggered" }`

6) Simulate full fiber provisioning workflow (installation path included)
- POST `/orders/{{ORDER_ID}}/simulate/fiber-provisioning`
- Body (optional stop): `{ "stopAt": "installed" }` or omit to go to `activated`
- Expect `{ success, executed: [...], order }`

7) Check order workflow and history
- GET `/orders/{{ORDER_ID}}/workflow/state`
- GET `/orders/{{ORDER_ID}}/history`

8) Preview campaign eligibility (day 7) for this order
- GET `/trials/order/{{ORDER_ID}}/campaigns/summary`
- For manual campaign execution (test mode): `POST /trials/campaigns/execute/7`

9) Trial transition: convert when ready (this is what can skip install for late converts)
- POST `/trials/{{TRIAL_ID}}/transition`
- Body:
```json
{ "action": "convert", "planId": "fiber-premium-200" }
```
- Expect OMS order to move to `activated` automatically as part of conversion gating.
- Verify: GET `/orders/{{ORDER_ID}}`

10) Optional: cancel or expire
- Body: `{ "action": "cancel" }` or `{ "action": "expire" }`

Notes
- Trial customers now follow full installation workflow by default; only when explicitly converting do we fast-track activation and consider install steps satisfied.
- Orders endpoints continue to list both trial and non-trial. Trial orders have onboarding type `trial` and are tracked separately for trial workflow and campaigns.
- For SMTP logs and campaign runs, use:
  - POST `/trials/campaigns/execute` (all due) or `/trials/campaigns/execute/7`
  - GET `/trials/order/{{ORDER_ID}}/campaigns/summary` to see sent vs remaining.

- Completed: updated simulation to include install for trials.
- Next: I’ll prepare a small Postman collection JSON for this flow if you want.



