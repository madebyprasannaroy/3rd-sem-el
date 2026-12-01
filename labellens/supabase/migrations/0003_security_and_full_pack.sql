-- Migration 0003: Security hardening, full_pack enum support, audit trigger coalesce, and persistent compliance rulesets.

-- 1. Support 'full_pack' in panel_type enum
ALTER TYPE panel_type ADD VALUE IF NOT EXISTS 'full_pack';

-- 2. Harden counterfeit_detection_logs INSERT policy (replace permissive WITH CHECK (true))
DROP POLICY IF EXISTS counterfeit_logs_insert ON counterfeit_detection_logs;
CREATE POLICY counterfeit_logs_insert ON counterfeit_detection_logs
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM scans s
      WHERE s.id = scan_id
        AND (s.owner_id = auth.uid() OR current_role_name() = 'inspector')
    )
  );

-- 3. Ensure audit_scan_status records actor_id even on admin status updates
CREATE OR REPLACE FUNCTION audit_scan_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF new.status IS DISTINCT FROM old.status THEN
    INSERT INTO audit_events(actor_id, action, target_type, target_id, detail)
    VALUES (
      COALESCE(auth.uid(), new.owner_id),
      'scan.status_changed',
      'scan',
      new.id,
      jsonb_build_object('from', old.status, 'to', new.status)
    );
  END IF;
  RETURN new;
END $$;

-- 4. Persistent Compliance Rulesets Table for Inspector Rule Governance
CREATE TABLE IF NOT EXISTS compliance_rulesets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  legal_source TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Legal Metrology', 'FSSAI Packaging', 'Nutritional Labeling')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'draft', 'deprecated')),
  version TEXT NOT NULL DEFAULT '2024.2',
  effective_from TEXT NOT NULL DEFAULT '2024-06-01',
  severity TEXT NOT NULL DEFAULT 'MAJOR' CHECK (severity IN ('CRITICAL', 'MAJOR', 'ADVISORY')),
  description TEXT NOT NULL,
  required_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_modified_by TEXT NOT NULL DEFAULT 'System Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE compliance_rulesets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rulesets_authenticated_read ON compliance_rulesets;
CREATE POLICY rulesets_authenticated_read ON compliance_rulesets
  FOR SELECT USING (true);

DROP POLICY IF EXISTS rulesets_inspector_write ON compliance_rulesets;
CREATE POLICY rulesets_inspector_write ON compliance_rulesets
  FOR ALL
  USING (current_role_name() = 'inspector')
  WITH CHECK (current_role_name() = 'inspector');

INSERT INTO compliance_rulesets (
  id, name, legal_source, category, status, version, effective_from, severity, description, required_fields, last_modified_by
) VALUES
(
  'LM-RULE-01',
  'Net Quantity Standardized Units',
  'Legal Metrology (Packaged Commodities) Rules, 2011 - Rule 12',
  'Legal Metrology',
  'active',
  '2024.1',
  '2024-01-01',
  'CRITICAL',
  'Net quantity must be declared in metric units (g, kg, ml, l) with appropriate numeral and letter size proportional to area of principal display panel.',
  '["net_quantity", "unit"]'::jsonb,
  'Govt Inspector ID #409'
),
(
  'LM-RULE-02',
  'Maximum Retail Price (MRP) Declaration',
  'Legal Metrology (Packaged Commodities) Rules, 2011 - Rule 6(1)(e)',
  'Legal Metrology',
  'active',
  '2024.1',
  '2024-01-01',
  'CRITICAL',
  'MRP must be declared clearly with prefix ''MRP Rs.'' or ''MRP ₹'' inclusive of all taxes, with unit sale price where applicable.',
  '["mrp"]'::jsonb,
  'Govt Inspector ID #409'
),
(
  'FSSAI-RULE-01',
  'Vegetarian / Non-Vegetarian Logo',
  'FSSAI (Packaging and Labelling) Regulations, 2011 - Clause 2.2.2(4)',
  'FSSAI Packaging',
  'active',
  '2024.1',
  '2024-01-01',
  'CRITICAL',
  'Green filled circle inside a green square for Vegetarian; Brown filled triangle inside brown square for Non-Vegetarian.',
  '["veg_non_veg"]'::jsonb,
  'FSSAI Senior Auditor #102'
),
(
  'FSSAI-RULE-02',
  'Nutritional Information per 100g / per serve',
  'FSSAI (Labelling and Display) Regulations, 2020',
  'Nutritional Labeling',
  'active',
  '2024.2',
  '2024-06-01',
  'MAJOR',
  'Must declare Energy (kcal), Protein (g), Carbohydrates (g), Total Sugars (g), Added Sugars (g), Total Fat (g), Saturated Fat (g), Trans Fat (g), and Sodium (mg).',
  '["energy_kcal", "total_sugar_g", "sodium_mg"]'::jsonb,
  'FSSAI Senior Auditor #102'
),
(
  'LM-RULE-03',
  'Consumer Care Details & Full Manufacturer Address',
  'Legal Metrology Rules 2011 - Rule 6(1)(f)',
  'Legal Metrology',
  'active',
  '2024.1',
  '2024-01-01',
  'MAJOR',
  'Name, address, telephone number, and email ID of the person or company that can be reached for consumer grievances.',
  '["manufacturer_address", "customer_care"]'::jsonb,
  'Govt Inspector ID #409'
)
ON CONFLICT (id) DO NOTHING;
