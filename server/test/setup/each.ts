import { vi } from 'vitest';

// Emails are printed in development; keep the test output readable
vi.spyOn(console, 'log').mockImplementation(() => undefined);
