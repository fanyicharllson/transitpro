import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test';

const password = 'Password123';
const api = '/api/v1';
const baseOrigin = process.env.E2E_BASE_URL ?? 'http://localhost:8080';
const loginContexts = new Map<string, APIRequestContext>();

async function login(email: string): Promise<APIRequestContext> {
  const existing = loginContexts.get(email);
  if (existing) return existing;
  const context = await request.newContext({
    baseURL: baseOrigin,
    extraHTTPHeaders: { Origin: baseOrigin },
  });
  const response = await context.post(`${api}/auth/login`, {
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  loginContexts.set(email, context);
  return context;
}

async function loginInDashboard(page: Page, email: string) {
  await page.goto(`${baseOrigin}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

async function ensureBookingFixture() {
  const manager = await login('manager@etoile.test');
  const fleet = await login('fleet@etoile.test');

  const branchesResponse = await manager.get(`${api}/agencies/me/branches`);
  const branches = (await branchesResponse.json()).data as { id: string; city: string }[];
  const origin = branches.find((branch) => branch.city === 'Douala');
  const destination = branches.find((branch) => branch.city === 'Yaoundé');
  expect(origin).toBeTruthy();
  expect(destination).toBeTruthy();

  let routesResponse = await manager.get(`${api}/booking/routes`);
  let routes = (await routesResponse.json()).data as { id: string }[];
  if (routes.length === 0) {
    const createdRoute = await manager.post(`${api}/booking/routes`, {
      data: {
        originCity: 'Douala',
        destinationCity: 'Yaoundé',
        durationMinutes: 240,
        basePrice: 6000,
      },
    });
    expect([201, 409]).toContain(createdRoute.status());
    routesResponse = await manager.get(`${api}/booking/routes`);
    routes = (await routesResponse.json()).data as { id: string }[];
  }
  expect(routes.length).toBeGreaterThan(0);

  let busesResponse = await fleet.get(`${api}/fleet/buses?limit=100`);
  let buses = (await busesResponse.json()).data.items as { id: string }[];
  if (buses.length === 0) {
    const createdBus = await fleet.post(`${api}/fleet/buses`, {
      data: {
        plateNumber: `LT ${Date.now().toString().slice(-6)} AB`,
        model: 'E2E Test Bus',
        capacity: 30,
        busClass: 'CLASSIC',
        odometerKm: 1000,
      },
    });
    expect(createdBus.status()).toBe(201);
    busesResponse = await fleet.get(`${api}/fleet/buses?limit=100`);
    buses = (await busesResponse.json()).data.items as { id: string }[];
  }
  expect(buses.length).toBeGreaterThan(0);

  return { manager, routes, buses, origin: origin!, destination: destination! };
}

test('agency signup, approval and staff invite', async ({ page }) => {
  await page.goto(`${baseOrigin}/register-agency`);
  await expect(page.getByText('Register your agency')).toBeVisible();

  const suffix = Date.now();
  const ownerEmail = `e2e.owner.${suffix}@example.com`;

  const publicContext = await request.newContext({ baseURL: baseOrigin });
  const registered = await publicContext.post(`${api}/agencies/register`, {
    headers: { Origin: baseOrigin },
    data: {
      agency: {
        name: `E2E Agency ${suffix}`,
        headOffice: 'Douala, Akwa',
        phone: '+237690000088',
        email: `e2e.agency.${suffix}@example.com`,
      },
      owner: {
        fullName: 'E2E Agency Owner',
        email: ownerEmail,
        phone: '+237690000089',
        password,
      },
    },
  });
  expect(registered.status()).toBe(201);
  const registeredBody = await registered.json();
  const agencyId = registeredBody.data.agency.id as string;

  const admin = await login('admin@transitpro.test');
  const approved = await admin.post(`${api}/agencies/admin/${agencyId}/approve`);
  expect(approved.status()).toBe(200);

  const owner = await login(ownerEmail);
  await owner.post(`${api}/agencies/me/branches`, {
    data: { name: 'Akwa', city: 'Douala', address: 'E2E test address' },
  });
  const branches = await owner.get(`${api}/agencies/me/branches`);
  const branch = (await branches.json()).data[0];
  expect(branch).toBeTruthy();

  const invited = await owner.post(`${api}/hr/invites`, {
    data: {
      fullName: 'E2E Counter Agent',
      email: `e2e.agent.${suffix}@example.com`,
      phone: '+237690000087',
      role: 'COUNTER_AGENT',
      branchId: branch.id,
    },
  });
  expect(invited.status()).toBe(201);
});

test('book and pay a seat, open boarding and board the ticket', async ({ page }) => {
  const fixture = await ensureBookingFixture();
  const { manager, routes, buses, origin, destination } = fixture;
  await loginInDashboard(page, 'manager@etoile.test');
  await page.goto(`${baseOrigin}/schedule`);
  await expect(page.getByRole('heading', { name: 'Schedule', exact: true })).toBeVisible();

  const departureAt = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
  const tripResponse = await manager.post(`${api}/booking/trips`, {
    data: {
      routeId: routes[0].id,
      busId: buses[0].id,
      departureAt,
      originBranchId: origin.id,
      destinationBranchId: destination.id,
      price: 6000,
    },
  });
  expect(tripResponse.status()).toBe(201);
  const trip = (await tripResponse.json()).data;

  const agent = await login('agent@etoile.test');
  const sold = await agent.post(`${api}/booking/tickets`, {
    data: {
      tripId: trip.id,
      seatNumber: 7,
      passengerName: 'Marie Ekane',
      paymentMethod: 'CASH',
    },
  });
  expect(sold.status()).toBe(201);
  const ticket = (await sold.json()).data;
  expect(ticket.code).toBeTruthy();

  await manager.patch(`${api}/booking/trips/${trip.id}/status`, { data: { status: 'BOARDING' } });
  const board = await agent.post(`${api}/booking/tickets/${ticket.code}/board`, {
    data: { tripId: trip.id },
  });
  expect(board.status()).toBe(200);
  expect((await board.json()).data.ok).toBe(true);
});

test('send, load, arrive and deliver a parcel with the delivery code', async ({ page }) => {
  const agent = await login('agent@etoile.test');
  await loginInDashboard(page, 'agent@etoile.test');
  await page.goto(`${baseOrigin}/parcels`);
  await expect(page.getByRole('heading', { name: 'Parcels', exact: true })).toBeVisible();

  const fixture = await ensureBookingFixture();
  const { manager, routes, buses, origin, destination } = fixture;
  const tripsResponse = await manager.get(`${api}/booking/trips?date=${new Date().toISOString().slice(0, 10)}`);
  let trip = (await tripsResponse.json()).data.items?.[0];
  if (!trip) {
    const created = await manager.post(`${api}/booking/trips`, {
      data: {
        routeId: routes[0].id,
        busId: buses[0].id,
        departureAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
        originBranchId: origin!.id,
        destinationBranchId: destination!.id,
        price: 6000,
      },
    });
    trip = (await created.json()).data;
  }

  const registered = await agent.post(`${api}/parcels`, {
    data: {
      destinationBranchId: destination!.id,
      senderName: 'E2E Sender',
      senderPhone: '+237670000010',
      receiverName: 'E2E Receiver',
      receiverPhone: '+237670000011',
      declaredContents: 'Documents',
      declaredValue: 50000,
      weightKg: 2,
      sealNumber: `E2E-${Date.now()}`,
      photoUrls: ['https://example.com/e2e.jpg'],
      homeDelivery: false,
      insured: false,
      paymentMethod: 'CASH',
    },
  });
  expect(registered.status()).toBe(201);
  const parcelData = await registered.json();
  const parcel = parcelData.data.parcel;
  const deliveryCode = parcelData.data.deliveryCode as string;

  const loaded = await agent.post(`${api}/parcels/${parcel.trackingCode}/scan`, {
    data: { type: 'LOADED', tripId: trip.id },
  });
  expect(loaded.status()).toBe(200);
  const departed = await agent.post(`${api}/parcels/${parcel.trackingCode}/scan`, { data: { type: 'DEPARTED' } });
  expect(departed.status()).toBe(200);

  const mvanAgent = await login('mvan.agent@etoile.test');
  const arrived = await mvanAgent.post(`${api}/parcels/${parcel.trackingCode}/scan`, {
    data: { type: 'ARRIVED', weightKg: 2 },
  });
  expect(arrived.status()).toBe(200);
  const delivered = await mvanAgent.post(`${api}/parcels/${parcel.trackingCode}/deliver`, {
    data: { otp: deliveryCode },
  });
  expect(delivered.status()).toBe(200);
  expect((await delivered.json()).data.status).toBe('DELIVERED');
});
