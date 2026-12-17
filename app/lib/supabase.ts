import { createClient } from '@supabase/supabase-js';

// Fallback to placeholder strings so the module never throws at import time
// if env vars are missing (e.g. corporate proxy stripping them, or missing .env.local).
// Actual Supabase API calls will fail gracefully — they're all wrapped in try/catch.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
