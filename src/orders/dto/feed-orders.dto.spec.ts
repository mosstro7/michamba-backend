import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FeedOrdersDto } from './feed-orders.dto';

const parsear = async (query: Record<string, unknown>) => {
  const dto = plainToInstance(FeedOrdersDto, query);
  return { dto, errores: await validate(dto) };
};

describe('FeedOrdersDto', () => {
  it('categoriaIds en CSV pasa a array, sin vacíos ni espacios', async () => {
    const { dto, errores } = await parsear({ categoriaIds: 'a, b,,c' });
    expect(errores).toHaveLength(0);
    expect(dto.categoriaIds).toEqual(['a', 'b', 'c']);
  });

  it('acepta el parámetro repetido', async () => {
    const { dto } = await parsear({ categoriaIds: ['a', 'b,c'] });
    expect(dto.categoriaIds).toEqual(['a', 'b', 'c']);
  });

  it('rechaza ids repetidos y un alcance inválido', async () => {
    expect((await parsear({ categoriaIds: 'a,a' })).errores).toHaveLength(1);
    expect((await parsear({ alcance: 'todos' })).errores).toHaveLength(1);
  });

  it('sin parámetros es válido', async () => {
    const { dto, errores } = await parsear({});
    expect(errores).toHaveLength(0);
    expect(dto.categoriaIds).toBeUndefined();
  });
});
