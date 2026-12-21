import { describe, it, expect } from "vitest";
import { descriviKeepalive, GIORNI_RITARDO_KEEPALIVE } from "./keepalive.js";

const ORA = 60 * 60 * 1000;
const GIORNO = 24 * ORA;

describe("descriviKeepalive", () => {
  it("restituisce null per valori mancanti o non validi", () => {
    expect(descriviKeepalive(null)).toBeNull();
    expect(descriviKeepalive(undefined)).toBeNull();
    expect(descriviKeepalive("")).toBeNull();
    expect(descriviKeepalive("non-una-data")).toBeNull();
  });

  it("formatta data e ora nel fuso locale (gg/mm/aaaa hh:mm)", () => {
    const locale = new Date(2026, 11, 21, 7, 5); // 21/12/2026 07:05 locale
    const r = descriviKeepalive(locale.toISOString(), new Date(locale.getTime() + 10 * 60 * 1000));
    expect(r.dataOra).toBe("21/12/2026 07:05");
  });

  it("descrive il tempo trascorso in ore e giorni", () => {
    const now = new Date(2026, 11, 21, 12, 0);
    const prima = (ms) => new Date(now.getTime() - ms).toISOString();
    expect(descriviKeepalive(prima(10 * 60 * 1000), now).trascorso).toBe("meno di un'ora fa");
    expect(descriviKeepalive(prima(ORA), now).trascorso).toBe("1 ora fa");
    expect(descriviKeepalive(prima(5 * ORA), now).trascorso).toBe("5 ore fa");
    expect(descriviKeepalive(prima(GIORNO), now).trascorso).toBe("1 giorno fa");
    expect(descriviKeepalive(prima(3 * GIORNO + 2 * ORA), now).trascorso).toBe("3 giorni fa");
  });

  it("segnala il ritardo solo oltre la soglia", () => {
    const now = new Date(2026, 11, 21, 12, 0);
    const prima = (ms) => new Date(now.getTime() - ms).toISOString();
    expect(descriviKeepalive(prima(GIORNI_RITARDO_KEEPALIVE * GIORNO), now).inRitardo).toBe(false);
    expect(descriviKeepalive(prima(GIORNI_RITARDO_KEEPALIVE * GIORNO + 1000), now).inRitardo).toBe(true);
  });

  it("non produce tempi negativi con timestamp nel futuro (orologi disallineati)", () => {
    const now = new Date(2026, 11, 21, 12, 0);
    const r = descriviKeepalive(new Date(now.getTime() + 5 * 60 * 1000).toISOString(), now);
    expect(r.trascorso).toBe("meno di un'ora fa");
    expect(r.inRitardo).toBe(false);
  });
});
