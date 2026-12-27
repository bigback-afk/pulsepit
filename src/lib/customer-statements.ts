import { Prisma } from '@prisma/client';

type Writer = {
  customerAccountStatement: {
    create: (args: { data: Prisma.CustomerAccountStatementUncheckedCreateInput }) => Promise<unknown>;
  };
};

export async function recordCustomerStatement(db: Writer, input: {
  userId: number;
  asset: string;
  ledgerClass: 'internal_cash' | 'custody';
  kind: string;
  openingBalance: string | number;
  amount: string | number;
  closingBalance: string | number;
  administratorUserId?: number | null;
  approverUserId?: number | null;
  reason: string;
  reference: string;
}) {
  return db.customerAccountStatement.create({
    data: {
      userId: input.userId,
      asset: input.asset,
      ledgerClass: input.ledgerClass,
      kind: input.kind,
      openingBalance: new Prisma.Decimal(input.openingBalance),
      amount: new Prisma.Decimal(input.amount),
      closingBalance: new Prisma.Decimal(input.closingBalance),
      administratorUserId: input.administratorUserId ?? null,
      approverUserId: input.approverUserId ?? null,
      reason: input.reason.slice(0, 240),
      reference: input.reference.slice(0, 64),
    },
  });
}
