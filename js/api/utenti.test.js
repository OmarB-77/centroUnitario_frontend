// Test di impostaNotificheEmail: validazione e mapping degli errori della RPC.
// Il client Supabase (caricato da CDN) è sostituito da un mock.
import { describe, it, expect, vi, beforeEach } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient.js", () => ({ supabase: { rpc } }));

const { impostaNotificheEmail } = await import("./utenti.js");

describe("impostaNotificheEmail", () => {
  beforeEach(() => rpc.mockReset());

  it("rifiuta id mancante o valore non booleano senza chiamare la RPC", async () => {
    expect((await impostaNotificheEmail("", true)).ok).toBe(false);
    expect((await impostaNotificheEmail("u1", "si")).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("chiama la RPC con i parametri corretti e restituisce il valore salvato", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    const r = await impostaNotificheEmail("u1", true);
    expect(rpc).toHaveBeenCalledWith("imposta_notifiche_email", {
      p_user_id: "u1",
      p_attivo: true,
    });
    expect(r).toEqual({ ok: true, data: true });
  });

  it("disattivazione: data false", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await impostaNotificheEmail("u1", false)).toEqual({ ok: true, data: false });
  });

  it("non Admin (42501) -> messaggio permessi", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Operazione riservata agli Admin." } });
    const r = await impostaNotificheEmail("u1", true);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/riservata agli Admin/);
  });

  it("utente inesistente (P0002) -> Utente non trovato", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "P0002", message: "Utente non trovato." } });
    expect((await impostaNotificheEmail("u1", true)).error).toBe("Utente non trovato.");
  });

  it("errore di rete (supabase-js lo restituisce in error) -> errore", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "TypeError: Failed to fetch" } });
    const r = await impostaNotificheEmail("u1", true);
    expect(r.ok).toBe(false);
  });
});
