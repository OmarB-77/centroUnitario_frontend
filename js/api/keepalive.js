// js/api/keepalive.js
//
// Layer API per lo stato del keepalive Supabase (solo Admin).
// Legge la riga singola di `stato_keepalive` (migrazione backend 0015),
// aggiornata dal workflow GitHub Actions tramite la RPC keepalive_ping().
// La policy RLS restituisce la riga solo all'Admin: per gli altri ruoli la
// risposta è vuota.
import { supabase } from "../supabaseClient.js";
import { ok, mappaErroreDb } from "./_errori.js";

/**
 * Ultimo keepalive registrato.
 * @returns {Promise<import('./_errori.js').RisultatoApi>}
 *   data = { ultimoPing: string, numeroPing: number } oppure null se mai eseguito
 */
export async function ultimoKeepalive() {
  try {
    const { data, error } = await supabase
      .from("stato_keepalive")
      .select("ultimo_ping, numero_ping")
      .maybeSingle();
    if (error) {
      return mappaErroreDb(error, { entita: "lo stato del keepalive" });
    }
    if (!data) return ok(null);
    return ok({ ultimoPing: data.ultimo_ping, numeroPing: Number(data.numero_ping) });
  } catch (e) {
    return mappaErroreDb(e, { entita: "lo stato del keepalive" });
  }
}
