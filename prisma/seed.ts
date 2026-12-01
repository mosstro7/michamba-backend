import { PrismaClient, Rol } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const CATEGORIAS = [
  'Limpieza',
  'Electricidad',
  'Plomería',
  'Pintura',
  'Jardinería',
  'Mudanzas',
  'Computación',
  'Carpintería',
  'Gas',
  'Albañilería',
  'Cerrajería',
  'Aire acondicionado',
  'Herrería',
  'Techos e impermeabilización',
];

async function main() {
  // Admin
  const email = 'admin@michamba.com';
  const existing = await prisma.usuario.findUnique({ where: { email } });

  if (existing) {
    console.log('Admin ya existe, nada que hacer.');
  } else {
    const passwordHash = await bcrypt.hash('Admin1234!', 10);
    await prisma.usuario.create({
      data: {
        nombre: 'Admin',
        apellido: 'MiChamba',
        email,
        passwordHash,
        rol: Rol.ADMIN,
        verificado: true,
      },
    });
    console.log('Usuario admin creado: admin@michamba.com');
  }

  // Categorías
  for (const nombre of CATEGORIAS) {
    await prisma.categoria.upsert({
      where: { nombre },
      update: {},
      create: { nombre },
    });
  }
  console.log(`Categorías verificadas: ${CATEGORIAS.join(', ')}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
