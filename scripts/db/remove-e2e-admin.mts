import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const targetEmail = "e2e-admin@vibemusic.test";
  const targetUid = "00000000-e2e0-4000-8000-000000000001";

  console.log(`Searching for account: ${targetEmail} / ${targetUid}`);

  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { id: targetUid },
        { email: { equals: targetEmail, mode: "insensitive" } },
      ],
    },
  });

  const admin = await prisma.admin.findFirst({
    where: {
      OR: [
        { uid: targetUid },
        { email: { equals: targetEmail, mode: "insensitive" } },
      ],
    },
  });

  console.log("Found User:", user ? { id: user.id, email: user.email, name: user.name } : "None");
  console.log("Found Admin:", admin ? { uid: admin.uid, email: admin.email, role: admin.role } : "None");

  if (!user && !admin) {
    console.log("No matching user or admin account found.");
    return;
  }

  const uids = new Set<string>();
  const emails = new Set<string>();

  if (user) {
    uids.add(user.id);
    if (user.email) emails.add(user.email.toLowerCase());
  }
  if (admin) {
    uids.add(admin.uid);
    if (admin.email) emails.add(admin.email.toLowerCase());
  }
  uids.add(targetUid);
  emails.add(targetEmail.toLowerCase());

  const uidList = Array.from(uids);
  const emailList = Array.from(emails);

  console.log("Deleting associated records for UIDs:", uidList, "and Emails:", emailList);

  await prisma.$transaction(async (tx) => {
    // 1. Delete Admin role overrides if any
    await tx.adminNotification.deleteMany({
      where: {
        OR: [
          ...emailList.map((e) => ({ title: { contains: e } })),
          ...emailList.map((e) => ({ body: { contains: e } })),
        ],
      },
    });

    // 2. Delete Admin record
    const deletedAdmin = await tx.admin.deleteMany({
      where: {
        OR: [
          { uid: { in: uidList } },
          { email: { in: emailList } },
        ],
      },
    });
    console.log(`Deleted ${deletedAdmin.count} Admin record(s).`);

    // 3. Delete user sessions, accounts, addresses, wishlist, compare
    await tx.session.deleteMany({ where: { userId: { in: uidList } } });
    await tx.account.deleteMany({ where: { userId: { in: uidList } } });
    await tx.address.deleteMany({ where: { userId: { in: uidList } } });
    await tx.wishlist.deleteMany({ where: { userId: { in: uidList } } });
    await tx.productCompareList.deleteMany({ where: { userId: { in: uidList } } });
    await tx.userNotification.deleteMany({ where: { userId: { in: uidList } } });

    // 4. Newsletter subscriptions
    await tx.newsletterSubscriber.deleteMany({
      where: { email: { in: emailList } },
    });

    // 5. Delete User record
    const deletedUser = await tx.user.deleteMany({
      where: {
        OR: [
          { id: { in: uidList } },
          { email: { in: emailList } },
        ],
      },
    });
    console.log(`Deleted ${deletedUser.count} User record(s).`);
  });

  console.log("Successfully removed from admin and user both!");
}

main()
  .catch((err) => {
    console.error("Error removing e2e-admin:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
