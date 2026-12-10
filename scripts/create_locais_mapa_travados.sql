-- Tabela de trava de localização exata no Mapa de Concentração de Entregas
-- Execute no SQL Editor do Supabase (projeto yqdiffvvnsizbgxtiyko) para sincronizar pins travados entre todos os dispositivos.

CREATE TABLE IF NOT EXISTS public.locais_mapa_travados (
  location_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  formatted_address TEXT,
  locked_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.locais_mapa_travados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all access" ON public.locais_mapa_travados;
CREATE POLICY "Allow all access"
  ON public.locais_mapa_travados
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.locais_mapa_travados TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
