import { ConfigService } from '@nestjs/config';
import { CloudinaryService } from './cloudinary.service';

const configCon = (valores: Record<string, string | undefined>) =>
  ({ get: (k: string) => valores[k] }) as unknown as ConfigService;

describe('CloudinaryService', () => {
  it('falla al construirse si falta alguna variable, nombrándola sin mostrar valores', () => {
    const config = configCon({
      CLOUDINARY_CLOUD_NAME: 'nube-x',
      CLOUDINARY_API_KEY: 'clave-secreta-x',
    });
    expect(() => new CloudinaryService(config)).toThrow(
      'Faltan variables de entorno de Cloudinary: CLOUDINARY_API_SECRET',
    );
    try {
      new CloudinaryService(config);
    } catch (e) {
      expect((e as Error).message).not.toContain('clave-secreta-x');
    }
  });

  it('urlFirmada devuelve una URL con vencimiento', () => {
    const servicio = new CloudinaryService(
      configCon({
        CLOUDINARY_CLOUD_NAME: 'demo',
        CLOUDINARY_API_KEY: '123',
        CLOUDINARY_API_SECRET: 'abc',
      }),
    );
    const antes = Date.now();
    const { url, expiraEn } = servicio.urlFirmada(
      'michamba/verificaciones/u1/doc',
      'pdf',
      600,
    );
    expect(url).toContain('expires_at=');
    expect(url).toContain('type=authenticated');
    expect(expiraEn.getTime()).toBeGreaterThanOrEqual(antes + 599_000);
    expect(expiraEn.getTime()).toBeLessThanOrEqual(antes + 601_000);
  });
});
