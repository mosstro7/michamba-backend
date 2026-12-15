import { corteDelPeriodo, proximaRenovacion } from './periodo';

const d = (iso: string) => new Date(iso);

describe('periodo (Tanda K)', () => {
  it('corta el mismo día y hora de cada mes', () => {
    const desde = d('2026-12-13T23:28:39.515Z'); // 13/12 20:28 en Argentina
    expect(corteDelPeriodo(desde, 1)).toEqual(d('2027-01-13T23:28:39.515Z'));
    expect(corteDelPeriodo(desde, 2)).toEqual(d('2027-02-13T23:28:39.515Z'));
    expect(corteDelPeriodo(desde, 13)).toEqual(d('2028-01-13T23:28:39.515Z'));
  });

  it('ajusta al fin de mes: 31/01 → 28/02 → 31/03', () => {
    const desde = d('2027-01-31T15:00:00Z');
    expect(corteDelPeriodo(desde, 1)).toEqual(d('2027-02-28T15:00:00Z'));
    expect(corteDelPeriodo(desde, 2)).toEqual(d('2027-03-31T15:00:00Z'));
    expect(corteDelPeriodo(desde, 3)).toEqual(d('2027-04-30T15:00:00Z'));
  });

  it('en año bisiesto el 31/01 corta el 29/02', () => {
    expect(corteDelPeriodo(d('2028-01-31T15:00:00Z'), 1)).toEqual(
      d('2028-02-29T15:00:00Z'),
    );
  });

  it('cuenta los días en la hora argentina, no en UTC', () => {
    // 31/01 02:00 UTC es el 30/01 23:00 en Argentina: corta el 28/02 23:00
    // de Argentina (01/03 02:00 UTC). En UTC daría el 28/02 02:00.
    expect(corteDelPeriodo(d('2027-01-31T02:00:00Z'), 1)).toEqual(
      d('2027-03-01T02:00:00Z'),
    );
    // 01/12 01:00 UTC es el 30/11 22:00 en Argentina: corta el 30/12 22:00.
    expect(corteDelPeriodo(d('2026-12-01T01:00:00Z'), 1)).toEqual(
      d('2026-12-31T01:00:00Z'),
    );
  });

  describe('proximaRenovacion', () => {
    const desde = d('2026-12-13T23:28:39.515Z');

    it('el mismo día que pasó a Premium es dentro de un mes', () => {
      expect(proximaRenovacion(desde, desde)).toEqual(
        d('2027-01-13T23:28:39.515Z'),
      );
    });

    it('un milisegundo antes del corte es ese corte', () => {
      expect(proximaRenovacion(desde, d('2027-01-13T23:28:39.514Z'))).toEqual(
        d('2027-01-13T23:28:39.515Z'),
      );
    });

    it('en el instante exacto del corte ya es el siguiente', () => {
      expect(proximaRenovacion(desde, d('2027-01-13T23:28:39.515Z'))).toEqual(
        d('2027-02-13T23:28:39.515Z'),
      );
    });

    it('después de muchos meses sigue en el corte que corresponde', () => {
      expect(proximaRenovacion(desde, d('2028-03-01T00:00:00Z'))).toEqual(
        d('2028-03-13T23:28:39.515Z'),
      );
      expect(proximaRenovacion(desde, d('2028-03-20T00:00:00Z'))).toEqual(
        d('2028-04-13T23:28:39.515Z'),
      );
    });

    it('con ajuste de fin de mes, después del 28/02 viene el 31/03', () => {
      const fin = d('2027-01-31T15:00:00Z');
      expect(proximaRenovacion(fin, d('2027-02-28T16:00:00Z'))).toEqual(
        d('2027-03-31T15:00:00Z'),
      );
    });
  });
});
