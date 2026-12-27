import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

function credentials(label: 'ADMIN' | 'SUPERADMIN') {
  const production = process.env.NODE_ENV === 'production';
  const username = (process.env[`${label}_USERNAME`] || (label === 'ADMIN' ? 'admin' : 'superadmin')).trim().toLowerCase();
  const email = (process.env[`${label}_EMAIL`] || (label === 'ADMIN' ? 'admin@pulsepit.local' : 'superadmin@pulsepit.local')).trim().toLowerCase();
  const password = process.env[`${label}_PASSWORD`] || (!production ? '@Qwerty1' : '');
  if (!/^[a-z0-9_.-]{3,32}$/.test(username)) throw new Error(`${label}_USERNAME must be 3-32 safe username characters.`);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`${label}_EMAIL must be a valid email address.`);
  if (!password || (production && password.length < 16)) throw new Error(`${label}_PASSWORD must be set; production passwords must be at least 16 characters.`);
  return { username, email, password };
}

async function provision(label: 'ADMIN' | 'SUPERADMIN', role: 'admin' | 'superadmin', fullName: string) {
  const { username, email, password } = credentials(label);
  const passwordHash = await bcrypt.hash(password, 12);
  const collision = await prisma.user.findUnique({ where: { username }, select: { email: true } });
  if (collision && collision.email !== email) throw new Error(`${label} username is already assigned to a different account.`);
  await prisma.user.upsert({
    where: { email },
    create: { email, username, passwordHash, fullName, role, status: 'active', emailVerifiedAt: new Date(), isBootstrapAdmin: label === 'ADMIN', staffKycRequired: false, mustChangePassword: false },
    update: { username, passwordHash, fullName, role, status: 'active', emailVerifiedAt: new Date(), isBootstrapAdmin: label === 'ADMIN', staffKycRequired: false, staffKycVerifiedAt: null, mustChangePassword: false },
  });
  console.log(`${role} provisioned: ${username} (${email})`);
}

async function main() {
  const admin = credentials('ADMIN');
  const superadmin = credentials('SUPERADMIN');
  if (admin.email === superadmin.email || admin.username === superadmin.username) throw new Error('Admin and superadmin must use different usernames and email addresses.');
  if (process.env.NODE_ENV === 'production' && admin.password === superadmin.password) throw new Error('Production admin and superadmin passwords must be different.');
  await provision('ADMIN', 'admin', 'Pulsepit Administrator');
  await provision('SUPERADMIN', 'superadmin', 'Pulsepit Superadmin');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => prisma.$disconnect());
