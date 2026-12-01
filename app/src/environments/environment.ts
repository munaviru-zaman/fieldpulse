// Development settings. `ng build` swaps this file for environment.prod.ts.
// The Supabase URL and publishable (anon) key are public by design: data is protected by RLS.
// Never put the service_role key or any other secret here.
export const environment = {
  production: false,
  supabaseUrl: 'https://your-project.supabase.co',
  supabaseKey: 'your-publishable-key',
};
