-- =============================================================================
-- Seed: service_categories
-- Description: Idempotent master data seed for the 11 standard root service
--              categories with spaced display_order (10..110). Preserves any
--              clinic-customized name, description, or display_order on re-run.
-- Requires: db/service_categories/schema.sql
-- Requires: db/service_categories/index.sql
-- =============================================================================

INSERT INTO service_categories (code, name, description, parent_category_id, is_custom, is_active, display_order)
VALUES
    ('CONSULTATION', 'บริการตรวจและให้คำปรึกษา', 'ตรวจอาการเจ็บป่วยทั่วไปและปรึกษาสัตวแพทย์', NULL, FALSE, TRUE, 10),
    ('HEALTH_CHECK', 'บริการตรวจสุขภาพ', 'โปรแกรมตรวจสุขภาพประจำปีและตรวจคัดกรองตามช่วงวัย', NULL, FALSE, TRUE, 20),
    ('VACCINATION', 'บริการฉีดวัคซีน', 'วัคซีนรวมสุนัข แมว พิษสุนัขบ้า และวัคซีนกระตุ้น', NULL, FALSE, TRUE, 30),
    ('MEDICAL_TREATMENT', 'บริการรักษาทางการแพทย์', 'ให้น้ำเกลือใต้ผิวหนัง ฉีดยาต่อเนื่อง และหัตถการรักษา', NULL, FALSE, TRUE, 40),
    ('SURGERY', 'บริการผ่าตัด', 'ผ่าตัดทำหมัน ผ่าตัดเนื้อเยื่อ และพักฟื้นระหว่างวัน', NULL, FALSE, TRUE, 50),
    ('DENTAL', 'บริการทันตกรรม', 'ขูดหินปูน ตรวจช่องปาก ถอนฟัน และกรอฟันสัตว์เล็ก', NULL, FALSE, TRUE, 60),
    ('LABORATORY', 'บริการตรวจทางห้องปฏิบัติการ', 'ตรวจเลือด CBC เคมีเลือด ค่าตับ-ไต และตรวจปัสสาวะ', NULL, FALSE, TRUE, 70),
    ('DIAGNOSTIC_IMAGING', 'บริการตรวจวินิจฉัยด้วยภาพ', 'ถ่ายภาพรังสีเอกซเรย์ (X-Ray) และอัลตราซาวนด์', NULL, FALSE, TRUE, 80),
    ('PREVENTIVE_CARE', 'บริการป้องกันโรค', 'หยอดป้องกันเห็บหมัด ถ่ายพยาธิ และป้องกันพยาธิหนอนหัวใจ', NULL, FALSE, TRUE, 90),
    ('WOUND_CARE', 'บริการทำแผลและดูแลบาดแผล', 'ตรวจติดตามอาการ ตัดไหม ล้างแผล และทำแผลหลังผ่าตัด', NULL, FALSE, TRUE, 100),
    ('OTHER_SERVICES', 'บริการอื่น ๆ', 'ออกใบรับรองสุขภาพ ฝังไมโครชิป และบริการทั่วไปอื่น ๆ', NULL, FALSE, TRUE, 110)
ON CONFLICT (code) WHERE code IS NOT NULL DO NOTHING;
