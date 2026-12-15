import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase =
  typeof supabaseUrl === 'string' &&
  supabaseUrl.trim() !== '' &&
  typeof supabaseKey === 'string' &&
  supabaseKey.trim() !== ''
    ? createClient(supabaseUrl, supabaseKey)
    : null
