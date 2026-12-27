# Source integration

This release is one Next.js 14 + React 18 + Prisma/MySQL application.

The canonical application source was taken from the newly uploaded `Pulsepit_Full_Source_2026-12-18_Wallet_LiveData(2).zip` and integrated with the admin/superadmin control-plane additions from the companion `Pulsepit_Full_Source_Admin_Superadmin_2026-12-18.zip` release. The two source trees share the same application structure and dependency manifest; the admin/superadmin tree adds the role-based control plane, protected APIs, platform settings model, and wallet-secret support guardrails. The final tree contains the full website plus both control-plane areas, not separate standalone admin apps.

A separate legacy PHP/MySQL archive is not copied into this Next.js runtime tree: it is a different backend architecture and duplicating its routes and database layer here would create conflicting implementations. Its prior functional concepts can be migrated deliberately as separate modules if required.

The only base-only directory discovered during comparison was an empty `src/app/api/marketing/register-token` folder with no source files, so no route implementation was omitted. All actual application files from the current full-source archive are represented in the merged project; changed files use the control-plane-integrated version, including its KYC, support, moderation, wallet-secret safeguards and staff authorization changes.
