import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CancelOrderDto } from './cancel-order.dto';
import { CreateOrderDto } from './create-order.dto';

const parsear = async <T extends object>(
  clase: new () => T,
  body: Record<string, unknown>,
) => {
  const dto = plainToInstance(clase, body);
  const errores = await validate(dto);
  return { dto, campos: errores.map((e) => e.property) };
};

const PEDIDO = {
  titulo: '  Pérdida en la canilla  ',
  descripcion: ' Gotea la canilla de la cocina ',
  categoriaId: 'cat-1',
  barrio: ' Palermo ',
};

describe('CreateOrderDto (Tanda P, R5)', () => {
  it('recorta los textos', async () => {
    const { dto, campos } = await parsear(CreateOrderDto, PEDIDO);
    expect(campos).toEqual([]);
    expect(dto.titulo).toBe('Pérdida en la canilla');
    expect(dto.descripcion).toBe('Gotea la canilla de la cocina');
    expect(dto.barrio).toBe('Palermo');
  });

  it('rechaza título, descripción y barrio vacíos o en blanco', async () => {
    const { campos } = await parsear(CreateOrderDto, {
      ...PEDIDO,
      titulo: '',
      descripcion: '   ',
      barrio: ' ',
    });
    expect(campos.sort()).toEqual(['barrio', 'descripcion', 'titulo']);
  });

  it('rechaza textos más largos que el máximo', async () => {
    const { campos } = await parsear(CreateOrderDto, {
      ...PEDIDO,
      titulo: 'x'.repeat(121),
      descripcion: 'x'.repeat(2001),
      barrio: 'x'.repeat(61),
    });
    expect(campos.sort()).toEqual(['barrio', 'descripcion', 'titulo']);
  });

  it('acepta los máximos justos', async () => {
    const { campos } = await parsear(CreateOrderDto, {
      ...PEDIDO,
      titulo: 'x'.repeat(120),
      descripcion: 'x'.repeat(2000),
      barrio: 'x'.repeat(60),
    });
    expect(campos).toEqual([]);
  });
});

describe('CancelOrderDto (Tanda P, R5 y decisión 3a)', () => {
  it('recorta el motivo; en blanco queda vacío (el servicio decide si hace falta)', async () => {
    const ok = await parsear(CancelOrderDto, { motivo: '  No puedo  ' });
    expect(ok.campos).toEqual([]);
    expect(ok.dto.motivo).toBe('No puedo');
    const blanco = await parsear(CancelOrderDto, { motivo: '   ' });
    expect(blanco.campos).toEqual([]);
    expect(blanco.dto.motivo).toBe('');
  });

  it('el motivo es opcional (pedido ABIERTO)', async () => {
    expect((await parsear(CancelOrderDto, {})).campos).toEqual([]);
  });

  it('rechaza un motivo de más de 500', async () => {
    const { campos } = await parsear(CancelOrderDto, {
      motivo: 'x'.repeat(501),
    });
    expect(campos).toEqual(['motivo']);
  });
});
