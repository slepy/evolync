/**
 * Sync endpoint - routes to appropriate sync logic based on user type
 *
 * Two sync modes:
 * 1. Organization Owner (instructor) → syncOrganization()
 * 2. Regular User (student) → syncUser()
 */

import { corsHeaders } from "../_shared/cors.ts";
import { SyncContext, SyncPushChanges } from "./types.ts";
import { columnMigratedTables } from "./utils.ts";
import { syncOrganization } from "./sync-organization.ts";
import { syncUser } from "./sync-user.ts";
import { restoreReadClient } from "./restore-client.ts";

/** Inject client construction only; authentication, routing and scoped reads stay real. */
export function createSyncHandler(createClient: (actorId?: string) => any) {
  return async (req: Request): Promise<Response> => {
    // Handle CORS
    if (req.method === "OPTIONS") {
      return new Response("ok", { headers: corsHeaders });
    }

    try {
      // =========================================================================
      // AUTHENTICATION
      // =========================================================================
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return new Response(
          JSON.stringify({ error: "No authorization header" }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }

      // Extract JWT token
      const token = authHeader.replace("Bearer ", "");

      // Create Supabase admin client for JWT verification and database operations
      const supabaseAdmin = createClient();

      // Verify JWT token
      const {
        data: { user },
        error: userError,
      } = await supabaseAdmin.auth.getUser(token);

      if (userError || !user) {
        console.error("[SYNC] Auth verification failed:", userError);
        return new Response(
          JSON.stringify({
            error: "Unauthorized",
            details: userError?.message,
          }),
          {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }

      // Parse request body
      const body: SyncPushChanges = await req.json();
      const {
        changes,
        lastPulledAt,
        migration,
        fullMemberPull,
        restoreSnapshot,
      } = body;
      if (
        restoreSnapshot &&
        (lastPulledAt !== 0 || Object.keys(changes ?? {}).length > 0)
      ) {
        throw new Error("Restore requires a full read with no pushed changes");
      }

      console.log(`[SYNC] Starting sync for user: ${user.id}`);

      // =========================================================================
      // ROUTE TO APPROPRIATE SYNC LOGIC
      // =========================================================================

      // Check if user owns an organization
      const { data: userOrg, error: orgError } = await supabaseAdmin
        .from("organizations")
        .select("id")
        .eq("owner_id", user.id)
        .is("deleted_at", null)
        .maybeSingle();

      if (orgError) {
        console.error("[SYNC] Error fetching user organization:", orgError);
        return new Response(
          JSON.stringify({ error: "Failed to fetch organization" }),
          {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }

      // Writes go through a client that names the verified user, so database
      // triggers (e.g. notifications) can tell who acted even with the service role.
      const supabaseActor = createClient(user.id);

      // Prepare context for sync functions
      const syncContext: SyncContext = {
        supabaseClient: restoreSnapshot
          ? restoreReadClient(supabaseActor)
          : supabaseActor,
        userId: user.id,
        changes,
        lastPulledAt,
        migratedTables: migration?.tables ?? [],
        columnMigratedTables: columnMigratedTables(migration),
        fullMemberPull: !!fullMemberPull,
      };

      let result;

      if (userOrg) {
        // ORGANIZATION OWNER MODE: Sync entire organization
        console.log(`[SYNC] Mode: ORGANIZATION (${userOrg.id})`);
        result = await syncOrganization(syncContext);
      } else {
        // USER MODE: Sync only user's school memberships
        console.log(`[SYNC] Mode: USER`);
        result = await syncUser(syncContext);
      }

      // Return sync result
      // Echoed so the client stops asking only once a server handled it.
      return new Response(
        JSON.stringify({
          ...result,
          fullMemberPull: syncContext.fullMemberPull,
          ...(restoreSnapshot ? { restoreSnapshotVersion: 1 } : {}),
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    } catch (error) {
      console.error("[SYNC] Sync error:", error);
      return new Response(
        JSON.stringify({
          error: error instanceof Error ? error.message : "Unknown error",
        }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }
  };
}
