import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  detectarFormato,
  nombreOriginalLegible,
  validarArchivo,
} from './archivos';

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
]);
const PDF = Buffer.from('%PDF-1.7\n');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const HEIC = Buffer.concat([
  Buffer.from([0, 0, 0, 0x18]),
  Buffer.from('ftypheic'),
]);

const archivo = (buffer: Buffer, mimetype: string, size = buffer.length) => ({
  buffer,
  mimetype,
  size,
});

describe('detectarFormato (magic bytes)', () => {
  it.each([
    [JPG, 'jpg'],
    [PNG, 'png'],
    [WEBP, 'webp'],
    [PDF, 'pdf'],
    [SVG, null],
    [HEIC, null],
    [Buffer.alloc(0), null],
  ])('detecta %#', (buf, esperado) => {
    expect(detectarFormato(buf)).toBe(esperado);
  });
});

describe('validarArchivo', () => {
  const IMAGENES = ['jpg', 'png', 'webp'] as const;

  it('acepta un png declarado como png y devuelve el formato', () => {
    expect(validarArchivo(archivo(PNG, 'image/png'), IMAGENES, 1000)).toBe(
      'png',
    );
  });

  it('400 si falta el archivo', () => {
    expect(() => validarArchivo(undefined, IMAGENES, 1000)).toThrow(
      BadRequestException,
    );
  });

  it('413 si supera el tamaño', () => {
    expect(() =>
      validarArchivo(archivo(PNG, 'image/png', 1001), IMAGENES, 1000),
    ).toThrow(PayloadTooLargeException);
  });

  it('400 para svg y heic aunque el mimetype sea de imagen', () => {
    expect(() =>
      validarArchivo(archivo(SVG, 'image/svg+xml'), IMAGENES, 1000),
    ).toThrow(BadRequestException);
    expect(() =>
      validarArchivo(archivo(HEIC, 'image/heic'), IMAGENES, 1000),
    ).toThrow(BadRequestException);
  });

  it('400 si el mimetype dice png pero el contenido es otro (magic bytes)', () => {
    expect(() =>
      validarArchivo(archivo(SVG, 'image/png'), IMAGENES, 1000),
    ).toThrow('El contenido del archivo no corresponde a un png');
    expect(() =>
      validarArchivo(archivo(JPG, 'image/png'), IMAGENES, 1000),
    ).toThrow(BadRequestException);
  });

  it('400 para un tipo válido en general pero no permitido acá (pdf como foto)', () => {
    expect(() =>
      validarArchivo(archivo(PDF, 'application/pdf'), IMAGENES, 1000),
    ).toThrow(BadRequestException);
    expect(validarArchivo(archivo(PDF, 'application/pdf'), ['pdf'], 1000)).toBe(
      'pdf',
    );
  });
});

describe('nombreOriginalLegible', () => {
  it('pasa de latin1 a UTF-8 y acota a 200 caracteres', () => {
    const latin1 = Buffer.from('título.pdf', 'utf8').toString('latin1');
    expect(nombreOriginalLegible(latin1)).toBe('título.pdf');
    expect(nombreOriginalLegible('a'.repeat(300))).toHaveLength(200);
    expect(nombreOriginalLegible(undefined)).toBeNull();
  });
});
