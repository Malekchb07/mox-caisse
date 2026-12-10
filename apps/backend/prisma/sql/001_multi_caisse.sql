-- Migration « plusieurs caisses par établissement » (à exécuter AVANT `prisma db push`
-- sur une base qui contient déjà un journal fiscal ; inutile sur une base neuve).
--
--   npm run db:migrate:registers -w @caisse/backend
--
-- Chaque journal existant devient celui de la première caisse de l'établissement,
-- dont l'identifiant est celui de l'établissement. Seule une colonne de
-- rattachement est ajoutée : les contenus signés, numéros et empreintes ne
-- changent pas (la vérification de la chaîne le confirme). Les déclencheurs
-- d'inaltérabilité sont suspendus le temps de la transaction, et un événement
-- d'audit trace la migration pour chaque société.
-- Idempotent : les colonnes ne sont ajoutées qu'une fois, la caisse principale
-- n'est créée que si elle manque. Lancer ensuite `prisma db push`.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'FiscalRecord' AND column_name = 'registerId'
  ) THEN
    RAISE NOTICE 'Migration déjà appliquée.';
    RETURN;
  END IF;

  -- Journal des tickets
  ALTER TABLE "FiscalRecord" DISABLE TRIGGER USER;
  ALTER TABLE "FiscalRecord" ADD COLUMN "registerId" TEXT;
  UPDATE "FiscalRecord" SET "registerId" = "branchId";
  ALTER TABLE "FiscalRecord" ALTER COLUMN "registerId" SET NOT NULL;
  DROP INDEX IF EXISTS "FiscalRecord_branchId_sequence_key";
  CREATE UNIQUE INDEX "FiscalRecord_registerId_sequence_key" ON "FiscalRecord" ("registerId", "sequence");
  ALTER TABLE "FiscalRecord" ENABLE TRIGGER USER;

  -- Clôtures Z
  ALTER TABLE "FiscalClosure" DISABLE TRIGGER USER;
  ALTER TABLE "FiscalClosure" ADD COLUMN "registerId" TEXT;
  UPDATE "FiscalClosure" SET "registerId" = "branchId";
  ALTER TABLE "FiscalClosure" ALTER COLUMN "registerId" SET NOT NULL;
  DROP INDEX IF EXISTS "FiscalClosure_branchId_number_key";
  CREATE UNIQUE INDEX "FiscalClosure_registerId_number_key" ON "FiscalClosure" ("registerId", "number");
  ALTER TABLE "FiscalClosure" ENABLE TRIGGER USER;

  -- Compteurs : un par caisse
  ALTER TABLE "FiscalSequence" DISABLE TRIGGER USER;
  ALTER TABLE "FiscalSequence" ADD COLUMN "registerId" TEXT;
  UPDATE "FiscalSequence" SET "registerId" = "branchId";
  ALTER TABLE "FiscalSequence" ALTER COLUMN "registerId" SET NOT NULL;
  ALTER TABLE "FiscalSequence" DROP CONSTRAINT "FiscalSequence_pkey";
  ALTER TABLE "FiscalSequence" ADD CONSTRAINT "FiscalSequence_pkey" PRIMARY KEY ("registerId");
  ALTER TABLE "FiscalSequence" ENABLE TRIGGER USER;

  -- État de transmission et pannes : par caisse
  IF to_regclass('"FiscalTransmissionState"') IS NOT NULL THEN
    ALTER TABLE "FiscalTransmissionState" ADD COLUMN "registerId" TEXT;
    UPDATE "FiscalTransmissionState" SET "registerId" = "branchId";
    ALTER TABLE "FiscalTransmissionState" ALTER COLUMN "registerId" SET NOT NULL;
    ALTER TABLE "FiscalTransmissionState" DROP CONSTRAINT "FiscalTransmissionState_pkey";
    ALTER TABLE "FiscalTransmissionState" ADD CONSTRAINT "FiscalTransmissionState_pkey" PRIMARY KEY ("registerId");
  END IF;
  IF to_regclass('"FiscalTransmissionOutage"') IS NOT NULL THEN
    ALTER TABLE "FiscalTransmissionOutage" ADD COLUMN "registerId" TEXT;
    UPDATE "FiscalTransmissionOutage" SET "registerId" = "branchId";
    ALTER TABLE "FiscalTransmissionOutage" ALTER COLUMN "registerId" SET NOT NULL;
  END IF;

  -- Sessions de tiroir
  ALTER TABLE "CashRegisterSession" ADD COLUMN "registerId" TEXT;
  UPDATE "CashRegisterSession" SET "registerId" = "branchId";
  ALTER TABLE "CashRegisterSession" ALTER COLUMN "registerId" SET NOT NULL;

  INSERT INTO "FiscalAuditEvent" ("id", "companyId", "branchId", "type", "severity", "details", "createdAt")
  SELECT gen_random_uuid()::text, c."id", NULL, 'schema_migration', 'warning',
         jsonb_build_object(
           'migration', '001_multi_caisse',
           'detail', 'Journal existant rattaché à la caisse principale de chaque établissement (contenus et empreintes inchangés).'
         ),
         NOW()
  FROM "Company" c
  WHERE EXISTS (SELECT 1 FROM "FiscalRecord" r WHERE r."companyId" = c."id");
END $$;

-- Caisse principale de chaque établissement (identifiant = celui de l'établissement).
CREATE TABLE IF NOT EXISTS "CashRegister" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "fiscalModuleId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CashRegister_pkey" PRIMARY KEY ("id")
);
INSERT INTO "CashRegister" ("id", "companyId", "branchId", "code", "name", "fiscalModuleId", "isActive", "createdAt", "updatedAt")
SELECT b."id", b."companyId", b."id", COALESCE(NULLIF(TRIM(b."cashRegisterId"), ''), 'CAISSE-1'),
       'Caisse principale', b."fiscalModuleId", true, NOW(), NOW()
FROM "Branch" b
WHERE NOT EXISTS (SELECT 1 FROM "CashRegister" r WHERE r."id" = b."id");

COMMIT;
