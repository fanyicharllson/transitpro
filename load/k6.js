// Load test of NFR-PERF-01: 95 % of the answers below 2 seconds with 200 concurrent users.
//   k6 run --env BASE_URL=http://localhost:8080 load/k6.js
// The API must run with a high RATE_LIMIT: here every user shares one address. Never aim it at a server that is not ours.
import http from 'k6/http';
import { check, sleep, Trend } from 'k6';

const BASE = `${__ENV.BASE_URL || 'http://localhost:8080'}/api/v1`;
const USERS = Number(__ENV.USERS || 200);
const PASSWORD = __ENV.PASSWORD || 'Password123';
const meDuration = new Trend('me_duration');
const dashboardDuration = new Trend('dashboard_duration');
const parcelListDuration = new Trend('parcel_list_duration');
const searchDuration = new Trend('search_duration');

export const options = {
  scenarios: {
    day: {
      executor: 'ramping-vus',
      stages: [
        { duration: '1m', target: USERS },
        { duration: '3m', target: USERS },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

// Two agencies: the sessions are opened once and shared (the log-in limit stays on)
const PEOPLE = ['owner@etoile.test', 'agent@etoile.test', 'manager@etoile.test', 'owner@savane.test', 'agent@savane.test'];

export function setup() {
  return PEOPLE.map((email) => {
    const r = http.post(`${BASE}/auth/login`, JSON.stringify({ email, password: PASSWORD }), { headers: { 'Content-Type': 'application/json' } });
    if (r.status !== 200) throw new Error(`Login ${email}: ${r.status}`);
    return r.cookies.tp_session[0].value;
  });
}

export default function (sessions) {
  const headers = { Cookie: `tp_session=${sessions[__VU % sessions.length]}` };
  const get = (path, name, trend) => {
    const response = http.get(`${BASE}${path}`, { headers, tags: { name } });
    trend.add(response.timings.duration);
    check(response, { [`${name} answers 200`]: (r) => r.status === 200 });
  };
  get('/auth/me', 'me', meDuration);
  sleep(1);
  get('/parcels/stats', 'dashboard', dashboardDuration);
  sleep(2);
  get('/parcels?page=1', 'parcel list', parcelListDuration);
  sleep(2);
  get('/parcels?q=677', 'search', searchDuration);
  sleep(Math.random() * 3);
}
