import { PrismaClient, Rol } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const email = 'admin@michamba.com';
  const existing = await prisma.usuario.findUnique({ where: { email } });

  if (existing) {
    console.log('Admin ya existe, nada que hacer.');
    return;
  }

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

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
