// Demo data so everyone can log in and click around.
// Run: npm run db:seed   (after npm run db:migrate)
// Every demo account uses the password Password123 (or SEED_PASSWORD when it is set)
import bcrypt from 'bcryptjs';
import { PrismaClient, type Role } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // Online, the demo accounts get a password of our own (SEED_PASSWORD), never the one written in a public repository
  const password = process.env.SEED_PASSWORD || 'Password123';
  if (process.env.NODE_ENV === 'production' && password === 'Password123') throw new Error('Set SEED_PASSWORD to seed an online database');
  const passwordHash = await bcrypt.hash(password, 12);

  const agency = await prisma.agency.upsert({
    where: { slug: 'etoile-voyages' },
    update: {},
    create: {
      name: 'Étoile Voyages',
      slug: 'etoile-voyages',
      status: 'APPROVED',
      verifiedAt: new Date(),
      headOffice: 'Douala, Akwa',
      phone: '+237600000000',
      email: 'contact@etoile.test',
      rccmNumber: 'RC/DLA/2019/B/0001',
      niuNumber: 'M000000000001X',
    },
  });

  // Safe to run again: branches and users are only created when missing
  const branch = async (name: string, city: string, address: string) =>
    (await prisma.branch.findFirst({ where: { agencyId: agency.id, name } })) ??
    prisma.branch.create({ data: { agencyId: agency.id, name, city, address } });
  const akwa = await branch('Akwa', 'Douala', 'Boulevard de la Liberté');
  const mvan = await branch('Mvan', 'Yaoundé', 'Gare routière de Mvan');

  // Parcels travel Akwa (Douala) → Mvan (Yaoundé): the mvan.* accounts receive and deliver them
  const people: { email: string; fullName: string; role: Role; jobTitle?: string; branchId?: string }[] = [
    { email: 'admin@transitpro.test', fullName: 'Platform Admin', role: 'PLATFORM_ADMIN' },
    { email: 'owner@etoile.test', fullName: 'Agency Owner', role: 'AGENCY_OWNER', jobTitle: 'Owner' },
    { email: 'manager@etoile.test', fullName: 'Alice Ngo', role: 'BRANCH_MANAGER', jobTitle: 'Branch manager' },
    { email: 'agent@etoile.test', fullName: 'Carine Ndoumbe', role: 'COUNTER_AGENT', jobTitle: 'Counter agent' },
    { email: 'driver@etoile.test', fullName: 'Jean Fotso', role: 'DRIVER', jobTitle: 'Driver' },
    { email: 'courier@etoile.test', fullName: 'Bernard Atangana', role: 'COURIER', jobTitle: 'Courier', branchId: mvan.id },
    { email: 'mvan.agent@etoile.test', fullName: 'Paul Essomba', role: 'COUNTER_AGENT', jobTitle: 'Counter agent', branchId: mvan.id },
    { email: 'mvan.manager@etoile.test', fullName: 'Grace Mballa', role: 'BRANCH_MANAGER', jobTitle: 'Branch manager', branchId: mvan.id },
    { email: 'fleet@etoile.test', fullName: 'Eric Tchinda', role: 'FLEET_MANAGER', jobTitle: 'Fleet manager' },
    { email: 'hr@etoile.test', fullName: 'Sandrine Mbida', role: 'HR_OFFICER', jobTitle: 'HR officer' },
    { email: 'accountant@etoile.test', fullName: 'Joseph Kamga', role: 'ACCOUNTANT', jobTitle: 'Accountant' },
    { email: 'customer@transitpro.test', fullName: 'Marie Ekane', role: 'CUSTOMER' },
  ];

  for (const p of people) {
    const isStaff = p.role !== 'CUSTOMER' && p.role !== 'PLATFORM_ADMIN';
    await prisma.user.upsert({
      where: { email: p.email },
      update: {},
      create: {
        email: p.email,
        fullName: p.fullName,
        role: p.role,
        passwordHash,
        agencyId: isStaff ? agency.id : null,
        employee: isStaff ? { create: { agencyId: agency.id, branchId: p.branchId ?? akwa.id, jobTitle: p.jobTitle ?? p.role } } : undefined,
      },
    });
  }

  // Second tenant: Savane Express. Same roles, other people: used to show that one agency never sees another's data.
  const savane = await prisma.agency.upsert({
    where: { slug: 'savane-express' },
    update: {},
    create: {
      name: 'Savane Express',
      slug: 'savane-express',
      status: 'APPROVED',
      verifiedAt: new Date(),
      headOffice: 'Bafoussam, Marché A',
      phone: '+237600000100',
      email: 'contact@savane.test',
      rccmNumber: 'RC/BAF/2021/B/0042',
      niuNumber: 'M000000000042Y',
    },
  });
  const savaneBranch = async (name: string, city: string, address: string) =>
    (await prisma.branch.findFirst({ where: { agencyId: savane.id, name } })) ??
    prisma.branch.create({ data: { agencyId: savane.id, name, city, address } });
  const marche = await savaneBranch('Marché A', 'Bafoussam', 'Avenue de la République');
  const bonaberi = await savaneBranch('Bonabéri', 'Douala', 'Rond-point Bonabéri');
  const savanePeople: { name: string; fullName: string; role: Role; jobTitle: string; branchId?: string }[] = [
    { name: 'owner', fullName: 'Rosine Kamdem', role: 'AGENCY_OWNER', jobTitle: 'Owner' },
    { name: 'manager', fullName: 'Didier Tagne', role: 'BRANCH_MANAGER', jobTitle: 'Branch manager' },
    { name: 'agent', fullName: 'Larissa Feudjio', role: 'COUNTER_AGENT', jobTitle: 'Counter agent' },
    { name: 'driver', fullName: 'Serge Nono', role: 'DRIVER', jobTitle: 'Driver' },
    { name: 'courier', fullName: 'Yves Mbarga', role: 'COURIER', jobTitle: 'Courier', branchId: bonaberi.id },
    { name: 'bonaberi.agent', fullName: 'Chantal Ewane', role: 'COUNTER_AGENT', jobTitle: 'Counter agent', branchId: bonaberi.id },
    { name: 'fleet', fullName: 'Alain Djoumessi', role: 'FLEET_MANAGER', jobTitle: 'Fleet manager' },
    { name: 'hr', fullName: 'Nadège Sop', role: 'HR_OFFICER', jobTitle: 'HR officer' },
    { name: 'accountant', fullName: 'Hervé Kenne', role: 'ACCOUNTANT', jobTitle: 'Accountant' },
  ];
  for (const p of savanePeople) {
    await prisma.user.upsert({
      where: { email: `${p.name}@savane.test` },
      update: {},
      create: {
        email: `${p.name}@savane.test`,
        fullName: p.fullName,
        role: p.role,
        passwordHash,
        agencyId: savane.id,
        employee: { create: { agencyId: savane.id, branchId: p.branchId ?? marche.id, jobTitle: p.jobTitle } },
      },
    });
  }

  // The first TransitPro admin is the master admin (can withdraw the platform's money)
  await prisma.user.update({ where: { email: 'admin@transitpro.test' }, data: { isMasterAdmin: true } });

  console.log('Seed done. Password of every demo account: SEED_PASSWORD, or Password123 when it is not set');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
