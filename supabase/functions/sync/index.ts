import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { createSyncHandler } from "./handler.ts";

Deno.serve(createSyncHandler((actorId) =>
  createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    actorId
      ? { global: { headers: { "x-evolync-actor": actorId } } }
      : undefined,
  )
));
