/**
 * Déclencheurs PostgreSQL garantissant l'inaltérabilité du journal fiscal
 * (art. 4 et 15 du décret 2019-1126) : aucune suppression, et aucune
 * modification hors des colonnes techniques de transmission et du
 * rattachement unique à une clôture.
 *
 * Seule une purge explicite (SET LOCAL caisse.fiscal_purge = 'on') permet de
 * supprimer des lignes ; elle est réservée aux bases de test et doit être
 * interdite en exploitation par les droits de la base de données.
 */
export const FISCAL_IMMUTABILITY_SQL: string[] = [
  `CREATE OR REPLACE FUNCTION caisse_fiscal_purge_allowed() RETURNS boolean AS $$
     SELECT coalesce(current_setting('caisse.fiscal_purge', true), '') = 'on';
   $$ LANGUAGE sql STABLE`,

  `CREATE OR REPLACE FUNCTION caisse_fiscal_record_guard() RETURNS trigger AS $$
   DECLARE
     mutable_columns text[] := ARRAY['transmissionStatus','transmissionAttempts','transmittedAt','transmissionRef','transmissionError','nextTransmissionAt','closureId'];
   BEGIN
     IF TG_OP = 'DELETE' THEN
       IF caisse_fiscal_purge_allowed() THEN RETURN OLD; END IF;
       RAISE EXCEPTION 'Journal fiscal inaltérable : suppression interdite (%).', TG_TABLE_NAME
         USING ERRCODE = 'P0001';
     END IF;
     IF OLD."closureId" IS NOT NULL AND NEW."closureId" IS DISTINCT FROM OLD."closureId" THEN
       RAISE EXCEPTION 'Journal fiscal inaltérable : enregistrement déjà clôturé.' USING ERRCODE = 'P0001';
     END IF;
     IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
       RAISE EXCEPTION 'Journal fiscal inaltérable : modification interdite.' USING ERRCODE = 'P0001';
     END IF;
     RETURN NEW;
   END;
   $$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION caisse_fiscal_closure_guard() RETURNS trigger AS $$
   DECLARE
     mutable_columns text[] := ARRAY['transmissionStatus','transmissionAttempts','transmittedAt','transmissionRef','transmissionError','nextTransmissionAt'];
   BEGIN
     IF TG_OP = 'DELETE' THEN
       IF caisse_fiscal_purge_allowed() THEN RETURN OLD; END IF;
       RAISE EXCEPTION 'Clôture fiscale inaltérable : suppression interdite.' USING ERRCODE = 'P0001';
     END IF;
     IF (to_jsonb(NEW) - mutable_columns) IS DISTINCT FROM (to_jsonb(OLD) - mutable_columns) THEN
       RAISE EXCEPTION 'Clôture fiscale inaltérable : modification interdite.' USING ERRCODE = 'P0001';
     END IF;
     RETURN NEW;
   END;
   $$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION caisse_fiscal_append_only_guard() RETURNS trigger AS $$
   BEGIN
     IF TG_OP = 'DELETE' AND caisse_fiscal_purge_allowed() THEN RETURN OLD; END IF;
     RAISE EXCEPTION 'Trace fiscale inaltérable (%).', TG_TABLE_NAME USING ERRCODE = 'P0001';
   END;
   $$ LANGUAGE plpgsql`,

  `CREATE OR REPLACE FUNCTION caisse_fiscal_sequence_guard() RETURNS trigger AS $$
   BEGIN
     IF TG_OP = 'DELETE' THEN
       IF caisse_fiscal_purge_allowed() THEN RETURN OLD; END IF;
       RAISE EXCEPTION 'Compteur fiscal inaltérable : suppression interdite.' USING ERRCODE = 'P0001';
     END IF;
     IF NEW."lastSequence" < OLD."lastSequence" OR NEW."lastClosureNumber" < OLD."lastClosureNumber" THEN
       RAISE EXCEPTION 'Compteur fiscal inaltérable : retour arrière interdit.' USING ERRCODE = 'P0001';
     END IF;
     RETURN NEW;
   END;
   $$ LANGUAGE plpgsql`,

  /* Une vente journalisée ne peut plus voir ses montants ni ses lignes changer. */
  `CREATE OR REPLACE FUNCTION caisse_fiscal_sale_guard() RETURNS trigger AS $$
   DECLARE
     target_sale text;
   BEGIN
     IF caisse_fiscal_purge_allowed() THEN
       IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
       RETURN NEW;
     END IF;
     IF TG_TABLE_NAME = 'Sale' THEN target_sale := OLD."id"; ELSE target_sale := OLD."saleId"; END IF;
     IF NOT EXISTS (SELECT 1 FROM "FiscalRecord" WHERE "saleId" = target_sale) THEN
       IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
       RETURN NEW;
     END IF;
     IF TG_OP = 'DELETE' THEN
       RAISE EXCEPTION 'Vente journalisée : suppression interdite.' USING ERRCODE = 'P0001';
     END IF;
     IF TG_TABLE_NAME = 'Sale' THEN
       IF (to_jsonb(NEW) - ARRAY['status','updatedAt','customerId','priceOverrideApprovedById']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','updatedAt','customerId','priceOverrideApprovedById']) THEN
         RAISE EXCEPTION 'Vente journalisée : montants et détails non modifiables.' USING ERRCODE = 'P0001';
       END IF;
     ELSIF (to_jsonb(NEW) - ARRAY['productId']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['productId']) THEN
       RAISE EXCEPTION 'Ligne de vente journalisée : modification interdite.' USING ERRCODE = 'P0001';
     END IF;
     RETURN NEW;
   END;
   $$ LANGUAGE plpgsql`,

  `DROP TRIGGER IF EXISTS caisse_fiscal_record_guard ON "FiscalRecord"`,
  `CREATE TRIGGER caisse_fiscal_record_guard BEFORE UPDATE OR DELETE ON "FiscalRecord"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_record_guard()`,
  `DROP TRIGGER IF EXISTS caisse_fiscal_closure_guard ON "FiscalClosure"`,
  `CREATE TRIGGER caisse_fiscal_closure_guard BEFORE UPDATE OR DELETE ON "FiscalClosure"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_closure_guard()`,
  `DROP TRIGGER IF EXISTS caisse_fiscal_audit_guard ON "FiscalAuditEvent"`,
  `CREATE TRIGGER caisse_fiscal_audit_guard BEFORE UPDATE OR DELETE ON "FiscalAuditEvent"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_append_only_guard()`,
  `DROP TRIGGER IF EXISTS caisse_fiscal_sequence_guard ON "FiscalSequence"`,
  `CREATE TRIGGER caisse_fiscal_sequence_guard BEFORE UPDATE OR DELETE ON "FiscalSequence"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_sequence_guard()`,
  `DROP TRIGGER IF EXISTS caisse_fiscal_sale_guard ON "Sale"`,
  `CREATE TRIGGER caisse_fiscal_sale_guard BEFORE UPDATE OR DELETE ON "Sale"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_sale_guard()`,
  `DROP TRIGGER IF EXISTS caisse_fiscal_sale_item_guard ON "SaleItem"`,
  `CREATE TRIGGER caisse_fiscal_sale_item_guard BEFORE UPDATE OR DELETE ON "SaleItem"
     FOR EACH ROW EXECUTE FUNCTION caisse_fiscal_sale_guard()`,
];
