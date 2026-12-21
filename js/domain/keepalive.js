// Logica di dominio: presentazione dell'ultimo keepalive Supabase.
//
// MODULO PURO — nessun accesso a DOM, rete o Supabase.
//
// Il workflow GitHub Actions (repo backend, supabase-keepalive.yml) gira il
// lunedì e il giovedì: l'intervallo massimo atteso tra due ping è di 4 giorni
// (giovedì → lunedì). Oltre questa soglia il keepalive è considerato in ritardo.

/** Giorni oltre i quali l'ultimo ping è considerato in ritardo. */
export const GIORNI_RITARDO_KEEPALIVE = 4;

const MS_GIORNO = 24 * 60 * 60 * 1000;

function pad(n) {
  return String(n).padStart(2, "0");
}

/**
 * Descrive l'ultimo keepalive per la UI.
 * Data e ora sono costruite dai componenti LOCALI (fuso del dispositivo),
 * non con toISOString().
 *
 * @param {string | null | undefined} ultimoPing timestamp ISO restituito da Supabase
 * @param {Date} [now=new Date()] istante di riferimento (iniettabile nei test)
 * @returns {{ dataOra: string, trascorso: string, inRitardo: boolean } | null}
 *   null se il timestamp manca o non è valido
 */
export function descriviKeepalive(ultimoPing, now = new Date()) {
  if (typeof ultimoPing !== "string" || ultimoPing === "") return null;
  const data = new Date(ultimoPing);
  if (Number.isNaN(data.getTime())) return null;

  const dataOra =
    `${pad(data.getDate())}/${pad(data.getMonth() + 1)}/${data.getFullYear()} ` +
    `${pad(data.getHours())}:${pad(data.getMinutes())}`;

  const diffMs = Math.max(0, now.getTime() - data.getTime());
  const giorni = Math.floor(diffMs / MS_GIORNO);
  const ore = Math.floor(diffMs / (60 * 60 * 1000));

  let trascorso;
  if (giorni >= 1) trascorso = giorni === 1 ? "1 giorno fa" : `${giorni} giorni fa`;
  else if (ore >= 1) trascorso = ore === 1 ? "1 ora fa" : `${ore} ore fa`;
  else trascorso = "meno di un'ora fa";

  return {
    dataOra,
    trascorso,
    inRitardo: diffMs > GIORNI_RITARDO_KEEPALIVE * MS_GIORNO,
  };
}
