// Browser tests only (npm run test:e2e). Points at a made-up address that the tests' fake backend
// (e2e/supabase-mock.ts) answers, so tests can never read or write the real project.
export const environment = {
  production: false,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseKey: 'test-publishable-key',
};
