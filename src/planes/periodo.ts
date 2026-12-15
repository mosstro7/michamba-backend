/**
 * Tanda K: período mensual de Premium. Los cortes son meses calendario desde
 * `premiumDesde`, contados en la hora de Argentina (UTC−3 fija, sin horario
 * de verano) para que la fecha que ve el usuario sea la del calendario local.
 * El día se ajusta a fin de mes: un Premium del 31/01 corta el 28/02 (o el
 * 29/02 en año bisiesto) y el 31/03.
 */

/** Argentina no tiene horario de verano: UTC−3 fija. */
const OFFSET_AR_MS = -3 * 60 * 60 * 1000;

const diasDelMes = (anio: number, mes: number) =>
  new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();

/**
 * El corte número `k` del período (k = 0 es el propio `desde`). Se suma en
 * la hora argentina y se ajusta el día al último del mes si no existe.
 */
export function corteDelPeriodo(desde: Date, k: number): Date {
  const local = new Date(desde.getTime() + OFFSET_AR_MS);
  const totalMeses = local.getUTCMonth() + k;
  const anio = local.getUTCFullYear() + Math.floor(totalMeses / 12);
  const mes = ((totalMeses % 12) + 12) % 12;
  const dia = Math.min(local.getUTCDate(), diasDelMes(anio, mes));
  const corteLocal = Date.UTC(
    anio,
    mes,
    dia,
    local.getUTCHours(),
    local.getUTCMinutes(),
    local.getUTCSeconds(),
    local.getUTCMilliseconds(),
  );
  return new Date(corteLocal - OFFSET_AR_MS);
}

/**
 * El primer corte `desde + k meses` (k ≥ 1) estrictamente posterior a
 * `ahora`. En el instante exacto de un corte, la renovación es la siguiente.
 * Es también el `premiumHasta` que toma una cancelación.
 */
export function proximaRenovacion(desde: Date, ahora: Date): Date {
  const a = new Date(ahora.getTime() + OFFSET_AR_MS);
  const d = new Date(desde.getTime() + OFFSET_AR_MS);
  const diferencia =
    (a.getUTCFullYear() - d.getUTCFullYear()) * 12 +
    (a.getUTCMonth() - d.getUTCMonth());
  let k = Math.max(1, diferencia);
  while (k > 1 && corteDelPeriodo(desde, k - 1) > ahora) k--;
  while (corteDelPeriodo(desde, k) <= ahora) k++;
  return corteDelPeriodo(desde, k);
}
