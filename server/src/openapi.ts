import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { ZodObject, ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import swaggerUi from 'swagger-ui-express';
import { requireAuth, requireMasterAdmin } from './middleware/auth';
import type { RequestSchemas } from './middleware/validate';
import { MODULES } from './routes';

// OpenAPI 3 document, built from the routers themselves: paths, request schemas (validate) and roles (requireRole)
// are read from the code, so the documentation can never be out of date.
//   GET /api/v1/docs              Swagger page
//   GET /api/v1/docs/openapi.json the document (import it in Postman)

type Handle = RequestHandler & { schemas?: RequestSchemas; roles?: string[] };
interface Layer {
  handle: Handle;
  route?: { path: string; methods: Record<string, boolean>; stack: Layer[] };
}

export interface Operation {
  method: string;
  path: string; // "/parcels/{id}/scan"
  tag: string;
  login: boolean;
  roles: string[]; // empty = any logged-in user (or public when login is false)
  planned: boolean; // answers 501 for now
  summary: string;
  schemas: RequestSchemas;
}

// Short titles. A route that is not built yet takes its title from notImplemented('...').
const SUMMARY: Record<string, string> = {
  'POST /auth/register': 'Create a customer account',
  'POST /auth/login': 'Log in (sets the httpOnly session cookie)',
  'POST /auth/google': 'Log in with a Google ID token',
  'POST /auth/password/forgot': 'Send a 6-digit reset code by email',
  'POST /auth/password/reset': 'Choose a new password with the code',
  'POST /auth/password/change': 'Change my password',
  'POST /auth/logout': 'Log out of this device',
  'POST /auth/logout-all': 'Log out of every device',
  'GET /auth/me': 'The logged-in account',
  'POST /agencies/register': 'An owner registers their agency (waits for verification)',
  'GET /agencies/me/documents': "My agency's legal documents",
  'PUT /agencies/me/documents/{type}': 'Upload or replace a document (the body is the file)',
  'GET /agencies/documents/{id}/file': 'Open a document (owner or TransitPro team)',
  'POST /agencies/me/resubmit': 'Rejected agency: ask for a new check',
  'GET /agencies/me/badge': 'Verified badge: price and status',
  'POST /agencies/me/badge': 'Buy the Verified badge with Mobile Money',
  'PUT /agencies/me/payout-account': 'Where TransitPro sends the money',
  'GET /agencies/me/branches': 'Branches of my agency',
  'POST /agencies/me/branches': 'Add a branch',
  'GET /agencies/admin/overview': 'Platform numbers',
  'GET /agencies/admin/pending': 'Agencies to verify',
  'GET /agencies/admin/list': 'Every agency (search, filters)',
  'GET /agencies/admin/payments': 'Every payment of the platform',
  'POST /agencies/admin': 'Add a client agency (verified at once)',
  'GET /agencies/admin/{id}': 'One agency: documents, owner, money',
  'POST /agencies/admin/{id}/suspend': 'Suspend an agency',
  'POST /agencies/admin/{id}/reactivate': 'Reactivate an agency',
  'POST /agencies/admin/{id}/approve': 'Approve an agency',
  'POST /agencies/admin/{id}/reject': 'Reject an agency with a reason',
  'GET /agencies': 'List verified agencies',
  'GET /agencies/{slug}': 'Public profile of a verified agency',
  'GET /parcels/track/{code}': 'Track a parcel (public, no personal data)',
  'POST /parcels': 'Register a parcel and take its fee',
  'GET /parcels': 'List and search parcels',
  'GET /parcels/stats': 'Dashboard numbers and alerts',
  'GET /parcels/mine': 'Parcels I am responsible for',
  'GET /parcels/{id}': 'One parcel with its chain of custody',
  'POST /parcels/{id}/scan': 'Handover: loaded, departed, arrived, given to a courier',
  'POST /parcels/{id}/cod-payment': 'Receiver pays the cash on delivery (held in escrow)',
  'POST /parcels/{id}/fee-payment': 'Take the fee again after a failed payment',
  'POST /parcels/{id}/deliver': "Deliver with the receiver's 4-digit code",
  'POST /parcels/{id}/refuse': 'Receiver refuses: claim and refund',
  'POST /parcels/{id}/release-hold': 'Branch manager releases a parcel on hold',
  'GET /parcels/{id}/receipt/pdf': 'Print the parcel receipt',
  'PATCH /parcels/{id}': 'Edit a parcel before loading',
  'POST /parcels/{id}/cancel': 'Cancel a parcel before loading',
  'POST /payments/webhooks/notchpay': 'Notch Pay callback (signed)',
  'GET /payments/{id}': 'Status of a payment',
  'POST /uploads': 'Upload a photo (the body is the image)',
  'GET /uploads/{name}': 'Open a photo stored on the server',
  'GET /payouts/mine': 'What TransitPro owes my agency, past payouts',
  'POST /payouts/mine/withdraw': "Withdraw my agency's money",
  'GET /payouts/admin/agencies': 'What TransitPro owes each agency',
  'GET /payouts/admin/history': 'Transfers sent',
  'POST /payouts/admin/agencies/{id}': 'Pay an agency',
  'GET /payouts/admin/revenue': "TransitPro's revenue",
  'POST /payouts/admin/withdraw': "Withdraw TransitPro's money (master admin)",
  'GET /audit/mine': 'Audit log of my agency',
  'GET /hr/invites/{token}': 'Open an invitation (public, from the email link)',
  'POST /hr/invites/{token}/accept': 'Accept an invitation: choose a password, the account is created',
  'GET /hr/invites': 'Invitations waiting (sent on approval, sent, expired)',
  'POST /hr/invites': 'Invite a staff member (sent at once, or when the agency is verified)',
  'POST /hr/invites/bulk': 'Invite many people at once (rows read from a CSV, Excel or PDF file)',
  'POST /hr/invites/{id}/resend': 'Send a new link',
  'POST /hr/invites/{id}/cancel': 'Cancel an invitation',
  'GET /hr/employees': 'Staff of the agency',
  'PATCH /hr/employees/{id}': 'Update an employee branch, licence, salary or active status',
  'POST /hr/payroll/run': 'Run monthly payroll and record salary expenses',
  'GET /finance/summary': 'Finance cards: revenue, expenses, margin, TransitPro fees, cash to hand in (today, week, month)',
  'GET /finance/revenue': 'Revenue and costs per day, route or bus',
  'GET /finance/payments': 'Payments of the agency, newest first',
  'GET /finance/expenses': 'Expenses of a period, with the total per category',
  'POST /finance/expenses': 'Record an expense (office, road toll...)',
  'GET /finance/remittances': 'Cash each person must hand in (the day, and older open days)',
  'GET /finance/remittances/mine': 'My cash to hand in (staff app)',
  'POST /finance/remittances/{id}/close': 'Branch manager closes a day of cash: SETTLED or SHORT',
  'GET /finance/reports/{kind}': 'A monthly report as a PDF: monthly, cash, buses, parcels or staff',
  'GET /booking/trips/search': 'Search trips of verified agencies (public)',
  'GET /booking/trips/{id}/seats': 'Seat map of a trip on sale (public)',
  'POST /booking/tickets': 'Book a seat and pay (Mobile Money in the app, cash at the counter)',
  'GET /booking/tickets/mine': 'My tickets: upcoming first',
  'GET /booking/tickets/{id}': 'One ticket (the Pay screen asks until it is PAID)',
  'GET /booking/trips/driver': 'My trips as a driver (a week back, two weeks ahead)',
  'GET /booking/routes': 'Routes of the agency',
  'POST /booking/routes': 'Add a route',
  'GET /booking/trips': 'Trips of one day',
  'POST /booking/trips': 'Schedule a trip (active bus, driver with a valid licence, no overlap)',
  'PATCH /booking/trips/{id}/status': 'Trip status: boarding, departed, arrived',
  'GET /booking/schedule': 'The week of departures, with what needs attention',
  'GET /booking/tickets/{id}/pdf': 'Download the paid ticket as a PDF',
  'POST /booking/tickets/{id}/cancel': 'Cancel a ticket before departure',
  'POST /booking/reviews': 'Review an arrived trip',
  'POST /booking/tickets/{code}/board': 'Scan and board a paid ticket',
  'GET /fleet/buses': 'Buses of the agency (next service first)',
  'GET /fleet/stats': 'Fleet counters: buses per status, trips blocked, services due, fuel this month',
  'GET /fleet/buses/{id}': 'One bus: open maintenance, trips blocked, spent this year, fuel fills, history',
  'POST /fleet/buses': 'Add a bus',
  'PATCH /fleet/buses/{id}': 'Update a bus (details, next service, active / out of service)',
  'GET /fleet/buses/{id}/maintenance': 'Maintenance history of a bus',
  'POST /fleet/maintenance': 'Open a maintenance record (bus in maintenance, its trips stop selling, cost to Finance)',
  'POST /fleet/maintenance/{id}/complete': 'Complete a maintenance record (bus active again)',
  'POST /fleet/fuel': 'Record a fuel fill (cost to Finance)',
  'POST /fleet/breakdowns': 'Driver reports a breakdown on the road',
  'POST /fleet/trips/{tripId}/location': 'Driver phone sends the bus position (every 30 s)',
  'GET /fleet/live': 'Buses on the road and couriers out, for the live map',
  'GET /fleet/live/couriers/{id}': "A courier's stops today (delivered, refused, still to deliver)",
  'GET /audit/admin': 'Audit log of the platform',
};

export function listOperations(): Operation[] {
  const out: Operation[] = [];
  for (const m of MODULES) {
    let login = false; // router.use(requireAuth) protects every route after it
    for (const layer of (m.router as unknown as { stack: Layer[] }).stack) {
      if (!layer.route) {
        if (layer.handle === requireAuth) login = true;
        continue;
      }
      const path = `${m.path}${layer.route.path === '/' ? '' : layer.route.path}`.replace(/:(\w+)/g, '{$1}');
      const handles = layer.route.stack.map((l) => l.handle);
      const schemas: RequestSchemas = {};
      for (const h of handles) Object.assign(schemas, h.schemas);
      const roles = handles.flatMap((h) => h.roles ?? []);
      if (handles.includes(requireMasterAdmin as Handle)) roles.push('PLATFORM_ADMIN');
      const todo = /notImplemented\)?\((['"`])((?:\\.|(?!\1).)*)\1/.exec(handles.map(String).join('\n'));
      for (const method of Object.keys(layer.route.methods)) {
        const key = `${method.toUpperCase()} ${path}`;
        out.push({
          method,
          path,
          tag: m.tag,
          login: login || handles.includes(requireAuth as Handle) || roles.length > 0,
          roles,
          planned: !!todo,
          summary: SUMMARY[key] ?? todo?.[2].replace(/\\(.)/g, '$1') ?? '',
          schemas,
        });
      }
    }
  }
  return out;
}

const json = (schema: ZodTypeAny) => {
  // The library's own types are too deep for TypeScript here: only its result matters
  const convert = zodToJsonSchema as unknown as (s: unknown, options: object) => Record<string, unknown>;
  const { $schema: _s, ...rest } = convert(schema, { target: 'openApi3', pipeStrategy: 'input', $refStrategy: 'none' });
  return rest;
};
const parameters = (schema: ZodTypeAny | undefined, where: 'path' | 'query') => {
  if (!schema) return [];
  const shape = (schema as ZodObject<Record<string, ZodTypeAny>>).shape;
  return Object.entries(shape).map(([name, s]) => ({ name, in: where, required: where === 'path' || !s.isOptional(), schema: json(s) }));
};
const errorAnswer = (description: string) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });

export function buildDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of listOperations()) {
    const known = parameters(op.schemas.params, 'path');
    const missing = [...op.path.matchAll(/\{(\w+)\}/g)]
      .map((x) => x[1])
      .filter((n) => !known.some((k) => k.name === n))
      .map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
    (paths[op.path] ??= {})[op.method] = {
      tags: [op.tag],
      summary: op.planned ? `${op.summary} (planned)` : op.summary,
      description: op.roles.length ? `Roles: ${[...new Set(op.roles)].join(', ')}` : op.login ? 'Any logged-in user' : 'Public',
      security: op.login ? [{ session: [] }] : [],
      parameters: [...known, ...missing, ...parameters(op.schemas.query, 'query')],
      ...(op.schemas.body ? { requestBody: { required: true, content: { 'application/json': { schema: json(op.schemas.body) } } } } : {}),
      responses: {
        '200': {
          description: 'Success',
          content: { 'application/json': { schema: { type: 'object', properties: { data: {} }, required: ['data'] } } },
        },
        '400': errorAnswer('Some fields are invalid, or a business rule refuses the action'),
        ...(op.login ? { '401': errorAnswer('Not logged in'), '403': errorAnswer('Role not allowed, or agency not verified') } : {}),
        ...(op.path.includes('{') ? { '404': errorAnswer('Not found (or belongs to another agency)') } : {}),
        '429': errorAnswer('Too many requests'),
        ...(op.planned ? { '501': errorAnswer('Not built yet') } : {}),
      },
    };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'TransitPro API',
      version: '1.0.0',
      description:
        'Intercity bus agencies in Cameroon: booking, parcels, finance. Success is { data }, errors are { error: { code, message, details } }. ' +
        'The session is an httpOnly cookie set by POST /auth/login. Each agency (tenant) only reaches its own data.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'tp_session' } },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string', example: 'VALIDATION_ERROR' }, message: { type: 'string' }, details: { type: 'object' } },
            },
          },
        },
      },
    },
    tags: MODULES.map((m) => ({ name: m.tag })),
    paths,
  };
}

let cached: ReturnType<typeof buildDocument> | null = null;
const document = () => (cached ??= buildDocument());

export const docsRouter = Router();
docsRouter.get('/openapi.json', (_req, res) => {
  res.json(document());
});
docsRouter.use('/', swaggerUi.serve, (req: Request, res: Response, next: NextFunction) => swaggerUi.setup(document(), { customSiteTitle: 'TransitPro API' })(req, res, next));
