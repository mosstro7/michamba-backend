/**
 * Tanda N2 por HTTP: el body de PATCH /proposals/:id/accept con el mismo
 * ValidationPipe que main.ts.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { ProposalsController } from './proposals.controller';
import { ProposalsService } from './proposals.service';

describe('PATCH /proposals/:id/accept: versionVista', () => {
  const accept = jest.fn().mockResolvedValue({ id: 'prop1' });
  let app: INestApplication<App>;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [ProposalsController],
      providers: [{ provide: ProposalsService, useValue: { accept } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { id: 'cli1' };
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => accept.mockClear());

  const patch = () => request(app.getHttpServer()).patch('/proposals/p1/accept');

  it('con versionVista: llega al servicio', async () => {
    await patch().send({ versionVista: 2 }).expect(200);
    expect(accept).toHaveBeenCalledWith('p1', 'cli1', 2);
  });

  // Transitorio: lo que manda el frontend publicado. En N2-02 pasa a ser 400.
  it('sin body y con body vacío: se acepta como antes', async () => {
    await patch().expect(200);
    await patch().set('Content-Type', 'application/json').expect(200);
    await patch().send({}).expect(200);
    expect(accept.mock.calls).toEqual(
      Array(3).fill(['p1', 'cli1', undefined]),
    );
  });

  it.each([0, -1, 1.5, 'dos', '2', null, true, [1]])(
    'versionVista %p: 400',
    async (versionVista) => {
      await patch().send({ versionVista }).expect(400);
      expect(accept).not.toHaveBeenCalled();
    },
  );
});
