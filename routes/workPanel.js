import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import archiver from 'archiver';

const router = express.Router();

// Network storage configuration - UPDATED FOR LINUX VPS
const UPLOADS_BASE_PATH = '/home/tasktracker/TaskTracker/backend/uploads';
const WORK_PANEL_PATH = path.join(UPLOADS_BASE_PATH, 'work-panel');

// Ensure directory exists
if (!fs.existsSync(WORK_PANEL_PATH)) {
  try {
    fs.mkdirSync(WORK_PANEL_PATH, { recursive: true });
    console.log(`✅ Created directory: ${WORK_PANEL_PATH}`);
  } catch (error) {
    console.error(`❌ Failed to create directory: ${error.message}`);
  }
}

const fileFilter = (req, file, cb) => {
  const allowedMimes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ];

  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only images, PDF, Word, and Excel files are allowed.'), false);
  }
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!fs.existsSync(WORK_PANEL_PATH)) {
      try {
        fs.mkdirSync(WORK_PANEL_PATH, { recursive: true });
        console.log(`✅ Created directory: ${WORK_PANEL_PATH}`);
      } catch (mkdirError) {
        console.error(`❌ Failed to create directory: ${mkdirError.message}`);
        // Fallback to local directory
        const fallbackPath = './uploads/work-panel';
        if (!fs.existsSync(fallbackPath)) {
          fs.mkdirSync(fallbackPath, { recursive: true });
        }
        cb(null, fallbackPath);
        return;
      }
    }
    
    cb(null, WORK_PANEL_PATH);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const randomString = Math.random().toString(36).substring(2, 9);
    const fileExtension = path.extname(file.originalname).toLowerCase();
    const filename = `${timestamp}_${randomString}${fileExtension}`;
    cb(null, filename);
  }
});

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: fileFilter
});

// Helper functions
const buildUpdateQuery = (formType, data, documentUrls, otherDocuments, familyGroup, userId, entryId, existingEntry = null) => {
  console.log(`🔧 Building UPDATE query for ${formType} entry ${entryId}`);
  console.log('📊 Update data received:', data);
  console.log('📎 Document URLs:', documentUrls);
  console.log('📁 Existing entry data:', existingEntry);
  
  // Special handling for family_groups to avoid duplicate key issues
  if (formType === 'family_groups') {
    const finalGroupName = data.groupName && data.groupName.trim() !== '' ? data.groupName : existingEntry?.group_name;
    const finalDescription = data.description && data.description.trim() !== '' ? data.description : existingEntry?.description;
    
    return {
      query: `
        UPDATE \`family_groups\` 
        SET group_name = ?, description = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: [
        finalGroupName || null,
        finalDescription || null,
        entryId
      ]
    };
  }

  // Helper function to determine final value (new value if provided, otherwise existing value)
  const getFinalValue = (newValue, existingValue, isDocument = false) => {
    if (isDocument) {
      // For documents: use new URL if provided, otherwise keep existing
      return newValue !== null && newValue !== undefined ? newValue : existingValue;
    }
    
    // For regular fields: use new value if not empty, otherwise keep existing
    if (newValue === null || newValue === undefined || newValue === '') {
      return existingValue;
    }
    return newValue;
  };

  // Helper function to get final JSON data
  const getFinalJsonValue = (newData, existingData) => {
    if (newData && Array.isArray(newData) && newData.length > 0) {
      return JSON.stringify(newData);
    }
    return existingData;
  };

  // Base update queries for all form types with partial updates
  const baseQueries = {
    proprietorship: {
      query: `
        UPDATE \`proprietorship\` 
        SET client_name = ?, pan_number = ?, mobile_number = ?, email = ?, address = ?,
            entity_name = ?, business_description = ?, business_type = ?, gstin = ?, msme_udhyam = ?, iec_code = ?, business_address = ?,
            din_number = ?, shareholding_data = ?, partner_data = ?,
            pan_document_url = ?, aadhaar_document_url = ?, gstin_document_url = ?, msme_document_url = ?, iec_document_url = ?,
            sales_bills_url = ?, purchase_bills_url = ?, client_photo_url = ?, rent_agreement_url = ?, electricity_bill_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.client_name),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.mobile, existing?.mobile_number),
        getFinalValue(data.email, existing?.email),
        getFinalValue(data.address, existing?.address),
        getFinalValue(data.entityName, existing?.entity_name),
        getFinalValue(data.businessDescription, existing?.business_description),
        getFinalValue(data.businessType, existing?.business_type),
        getFinalValue(data.gstin, existing?.gstin),
        getFinalValue(data.msme, existing?.msme_udhyam),
        getFinalValue(data.iec, existing?.iec_code),
        getFinalValue(data.businessAddress, existing?.business_address),
        getFinalValue(data.din, existing?.din_number),
        getFinalJsonValue(data.shareholdingData, existing?.shareholding_data),
        getFinalJsonValue(data.partnerData, existing?.partner_data),
        getFinalValue(documentUrls.pan_document_url, existing?.pan_document_url, true),
        getFinalValue(documentUrls.aadhaar_document_url, existing?.aadhaar_document_url, true),
        getFinalValue(documentUrls.gstin_document_url, existing?.gstin_document_url, true),
        getFinalValue(documentUrls.msme_document_url, existing?.msme_document_url, true),
        getFinalValue(documentUrls.iec_document_url, existing?.iec_document_url, true),
        getFinalValue(documentUrls.sales_bills_url, existing?.sales_bills_url, true),
        getFinalValue(documentUrls.purchase_bills_url, existing?.purchase_bills_url, true),
        getFinalValue(documentUrls.client_photo_url, existing?.client_photo_url, true),
        getFinalValue(documentUrls.rent_agreement_url, existing?.rent_agreement_url, true),
        getFinalValue(documentUrls.electricity_bill_url, existing?.electricity_bill_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    firm: {
      query: `
        UPDATE \`firm\` 
        SET name = ?, pan_number = ?, business_description = ?, business_type = ?, gstin = ?, msme_udhyam = ?, iec_code = ?, business_address = ?,
            date_of_incorporation = ?, number_of_partners = ?, authorized_signatory = ?,
            partnership_pan_url = ?, partnership_deed_url = ?, gstin_document_url = ?, msme_document_url = ?, iec_document_url = ?,
            sales_bills_url = ?, purchase_bills_url = ?, authorized_letter_url = ?, rent_agreement_url = ?, electricity_bill_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.businessDescription, existing?.business_description),
        getFinalValue(data.businessType, existing?.business_type),
        getFinalValue(data.gstin, existing?.gstin),
        getFinalValue(data.msme, existing?.msme_udhyam),
        getFinalValue(data.iec, existing?.iec_code),
        getFinalValue(data.businessAddress, existing?.business_address),
        getFinalValue(data.dateOfIncorporation, existing?.date_of_incorporation),
        getFinalValue(data.numberOfPartners, existing?.number_of_partners),
        getFinalValue(data.authorizedSignatory, existing?.authorized_signatory),
        getFinalValue(documentUrls.partnership_pan_url, existing?.partnership_pan_url, true),
        getFinalValue(documentUrls.partnership_deed_url, existing?.partnership_deed_url, true),
        getFinalValue(documentUrls.gstin_document_url, existing?.gstin_document_url, true),
        getFinalValue(documentUrls.msme_document_url, existing?.msme_document_url, true),
        getFinalValue(documentUrls.iec_document_url, existing?.iec_document_url, true),
        getFinalValue(documentUrls.sales_bills_url, existing?.sales_bills_url, true),
        getFinalValue(documentUrls.purchase_bills_url, existing?.purchase_bills_url, true),
        getFinalValue(documentUrls.authorized_letter_url, existing?.authorized_letter_url, true),
        getFinalValue(documentUrls.rent_agreement_url, existing?.rent_agreement_url, true),
        getFinalValue(documentUrls.electricity_bill_url, existing?.electricity_bill_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    company: {
      query: `
        UPDATE \`company\` 
        SET name = ?, pan_number = ?, business_description = ?, business_type = ?, cin = ?, gstin = ?, msme_udhyam = ?, iec_code = ?, startup_reg_no = ?,
            business_address = ?, incorporation_date = ?, website = ?, company_email = ?, number_of_directors = ?, number_of_shareholders = ?,
            authorized_signatory = ?, authorized_shares_count = ?, authorized_shares_face_value = ?, paidup_shares_count = ?, paidup_shares_face_value = ?,
            shareholding_data = ?, partner_data = ?,
            pan_document_url = ?, moa_url = ?, gstin_document_url = ?, msme_document_url = ?, iec_document_url = ?,
            sales_bills_url = ?, purchase_bills_url = ?, auth_letter_url = ?, rent_agreement_url = ?, electricity_bill_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.businessDescription, existing?.business_description),
        getFinalValue(data.businessType, existing?.business_type),
        getFinalValue(data.cin, existing?.cin),
        getFinalValue(data.gstin, existing?.gstin),
        getFinalValue(data.msme, existing?.msme_udhyam),
        getFinalValue(data.iec, existing?.iec_code),
        getFinalValue(data.startupRegNo, existing?.startup_reg_no),
        getFinalValue(data.businessAddress, existing?.business_address),
        getFinalValue(data.incorporationDate, existing?.incorporation_date),
        getFinalValue(data.website, existing?.website),
        getFinalValue(data.companyEmail, existing?.company_email),
        getFinalValue(data.numberOfDirectors, existing?.number_of_directors),
        getFinalValue(data.numberOfShareholders, existing?.number_of_shareholders),
        getFinalValue(data.authorizedSignatory, existing?.authorized_signatory),
        getFinalValue(data.authorizedSharesCount, existing?.authorized_shares_count),
        getFinalValue(data.authorizedSharesFaceValue, existing?.authorized_shares_face_value),
        getFinalValue(data.paidupSharesCount, existing?.paidup_shares_count),
        getFinalValue(data.paidupSharesFaceValue, existing?.paidup_shares_face_value),
        getFinalJsonValue(data.shareholdingData, existing?.shareholding_data),
        getFinalJsonValue(data.partnerData, existing?.partner_data),
        getFinalValue(documentUrls.pan_document_url, existing?.pan_document_url, true),
        getFinalValue(documentUrls.moa_url, existing?.moa_url, true),
        getFinalValue(documentUrls.gstin_document_url, existing?.gstin_document_url, true),
        getFinalValue(documentUrls.msme_document_url, existing?.msme_document_url, true),
        getFinalValue(documentUrls.iec_document_url, existing?.iec_document_url, true),
        getFinalValue(documentUrls.sales_bills_url, existing?.sales_bills_url, true),
        getFinalValue(documentUrls.purchase_bills_url, existing?.purchase_bills_url, true),
        getFinalValue(documentUrls.auth_letter_url, existing?.auth_letter_url, true),
        getFinalValue(documentUrls.rent_agreement_url, existing?.rent_agreement_url, true),
        getFinalValue(documentUrls.electricity_bill_url, existing?.electricity_bill_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    individual: {
      query: `
        UPDATE \`individual\` 
        SET name = ?, pan_number = ?, mobile_number = ?, email = ?, address = ?, aadhaar_number = ?,
            pan_document_url = ?, aadhaar_document_url = ?, client_photo_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.mobile, existing?.mobile_number),
        getFinalValue(data.email, existing?.email),
        getFinalValue(data.address, existing?.address),
        getFinalValue(data.aadhaar, existing?.aadhaar_number),
        getFinalValue(documentUrls.pan_document_url, existing?.pan_document_url, true),
        getFinalValue(documentUrls.aadhaar_document_url, existing?.aadhaar_document_url, true),
        getFinalValue(documentUrls.client_photo_url, existing?.client_photo_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    huf: {
      query: `
        UPDATE \`huf\` 
        SET name = ?, pan_number = ?, mobile_number = ?, email = ?, address = ?, aadhaar_number = ?,
            entity_name = ?, business_description = ?, business_type = ?, gstin = ?, msme_udhyam = ?, iec_code = ?, business_address = ?,
            partner_details = ?,
            rent_agreement_url = ?, electricity_bill_url = ?, gstin_document_url = ?, msme_document_url = ?, iec_document_url = ?,
            sales_bills_url = ?, purchase_bills_url = ?, huf_deed_url = ?, pan_document_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.mobile, existing?.mobile_number),
        getFinalValue(data.email, existing?.email),
        getFinalValue(data.address, existing?.address),
        getFinalValue(data.aadhaar, existing?.aadhaar_number),
        getFinalValue(data.entityName, existing?.entity_name),
        getFinalValue(data.businessDescription, existing?.business_description),
        getFinalValue(data.businessType, existing?.business_type),
        getFinalValue(data.gstin, existing?.gstin),
        getFinalValue(data.msme, existing?.msme_udhyam),
        getFinalValue(data.iec, existing?.iec_code),
        getFinalValue(data.businessAddress, existing?.business_address),
        getFinalJsonValue(data.partnerDetails, existing?.partner_details),
        getFinalValue(documentUrls.rent_agreement_url, existing?.rent_agreement_url, true),
        getFinalValue(documentUrls.electricity_bill_url, existing?.electricity_bill_url, true),
        getFinalValue(documentUrls.gstin_document_url, existing?.gstin_document_url, true),
        getFinalValue(documentUrls.msme_document_url, existing?.msme_document_url, true),
        getFinalValue(documentUrls.iec_document_url, existing?.iec_document_url, true),
        getFinalValue(documentUrls.sales_bills_url, existing?.sales_bills_url, true),
        getFinalValue(documentUrls.purchase_bills_url, existing?.purchase_bills_url, true),
        getFinalValue(documentUrls.huf_deed_url, existing?.huf_deed_url, true),
        getFinalValue(documentUrls.pan_document_url, existing?.pan_document_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    audit: {
      query: `
        UPDATE \`audit\` 
        SET pan_number = ?, name = ?, firm_name = ?, financial_year = ?,
            tax_audit_report_url = ?, balance_sheet_url = ?, itr_v_url = ?, computation_chart_url = ?,
            form_26as_url = ?, engagement_letter_url = ?, appointment_letter_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.firmName, existing?.firm_name),
        getFinalValue(data.financialYear, existing?.financial_year),
        getFinalValue(documentUrls.tax_audit_report_url, existing?.tax_audit_report_url, true),
        getFinalValue(documentUrls.balance_sheet_url, existing?.balance_sheet_url, true),
        getFinalValue(documentUrls.itr_v_url, existing?.itr_v_url, true),
        getFinalValue(documentUrls.computation_chart_url, existing?.computation_chart_url, true),
        getFinalValue(documentUrls.form_26as_url, existing?.form_26as_url, true),
        getFinalValue(documentUrls.engagement_letter_url, existing?.engagement_letter_url, true),
        getFinalValue(documentUrls.appointment_letter_url, existing?.appointment_letter_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    itr: {
      query: `
        UPDATE \`itr\` 
        SET pan_number = ?, name = ?, financial_year = ?,
            itr_form_url = ?, form_26as_url = ?, itr_v_url = ?, computation_chart_url = ?,
            other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.financialYear, existing?.financial_year),
        getFinalValue(documentUrls.itr_form_url, existing?.itr_form_url, true),
        getFinalValue(documentUrls.form_26as_url, existing?.form_26as_url, true),
        getFinalValue(documentUrls.itr_v_url, existing?.itr_v_url, true),
        getFinalValue(documentUrls.computation_chart_url, existing?.computation_chart_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    due_dates: {
      query: `
        UPDATE \`due_dates\` 
        SET name = ?, type = ?, description = ?, pan_number = ?, issue_date = ?, expiry_date = ?, remaining_days = ?, 
            updated_by = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.name, existing?.name),
        getFinalValue(data.type, existing?.type),
        getFinalValue(data.description, existing?.description),
        getFinalValue(data.pan, existing?.pan_number),
        getFinalValue(data.issueDate, existing?.issue_date),
        getFinalValue(data.expiryDate, existing?.expiry_date),
        getFinalValue(data.remainingDays, existing?.remaining_days),
        userId,
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    visiting_cards: {
      query: `
        UPDATE \`visiting_cards\` 
        SET company_name = ?, contact_person = ?, mobile_number = ?, email = ?, business_description = ?, address = ?,
            city = ?, state = ?, pincode = ?, website = ?, visiting_card_url = ?, other_documents = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.companyName, existing?.company_name),
        getFinalValue(data.contactPerson, existing?.contact_person),
        getFinalValue(data.mobile, existing?.mobile_number),
        getFinalValue(data.email, existing?.email),
        getFinalValue(data.businessDescription, existing?.business_description),
        getFinalValue(data.address, existing?.address),
        getFinalValue(data.city, existing?.city),
        getFinalValue(data.state, existing?.state),
        getFinalValue(data.pincode, existing?.pincode),
        getFinalValue(data.website, existing?.website),
        getFinalValue(documentUrls.visiting_card_url, existing?.visiting_card_url, true),
        getFinalValue(otherDocuments, existing?.other_documents),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    },

    operations: {
      query: `
        UPDATE \`operations\` 
        SET operation_type = ?, description = ?, details = ?, status = ?, family_group = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      values: (existing) => [
        getFinalValue(data.operationType, existing?.operation_type),
        getFinalValue(data.description, existing?.description),
        getFinalJsonValue(data.details, existing?.details),
        getFinalValue(data.status, existing?.status),
        getFinalValue(familyGroup, existing?.family_group),
        entryId
      ]
    }
  };

  const queryConfig = baseQueries[formType];
  
  if (!queryConfig) {
    console.error(`❌ No UPDATE query configuration found for form type: ${formType}`);
    throw new Error(`Unsupported form type for update: ${formType}`);
  }

  // Get the final values using the existing entry data
  const finalValues = queryConfig.values(existingEntry);
  
  console.log(`✅ Built UPDATE query for ${formType} with ${finalValues.length} parameters`);
  console.log('📋 Final update values:', finalValues);
  
  return {
    query: queryConfig.query,
    values: finalValues
  };
};

// Apply middleware to all routes
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Function to create table if not exists
const createTableIfNotExists = async (connection, tableName) => {
  try {
    const [tables] = await connection.execute(
      `SHOW TABLES LIKE '${tableName}'`
    );

    if (tables.length === 0) {
      console.log(`🔄 Creating table: ${tableName}`);

      let createTableQuery;

      switch (tableName) {
        case 'proprietorship':
          createTableQuery = `
            CREATE TABLE \`proprietorship\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              client_name VARCHAR(255) NOT NULL,
              pan_number VARCHAR(20),
              mobile_number VARCHAR(15),
              email VARCHAR(100),
              address TEXT,
              entity_name VARCHAR(255),
              business_description TEXT,
              business_type VARCHAR(100),
              gstin VARCHAR(50),
              msme_udhyam VARCHAR(50),
              iec_code VARCHAR(50),
              business_address TEXT,
              din_number VARCHAR(50),
              shareholding_data JSON,
              partner_data JSON,
              pan_document_url VARCHAR(500),
              aadhaar_document_url VARCHAR(500),
              gstin_document_url VARCHAR(500),
              msme_document_url VARCHAR(500),
              iec_document_url VARCHAR(500),
              sales_bills_url VARCHAR(500),
              purchase_bills_url VARCHAR(500),
              client_photo_url VARCHAR(500),
              rent_agreement_url VARCHAR(500),
              electricity_bill_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'firm':
          createTableQuery = `
            CREATE TABLE \`firm\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              pan_number VARCHAR(20),
              business_description TEXT,
              business_type VARCHAR(100),
              gstin VARCHAR(50),
              msme_udhyam VARCHAR(50),
              iec_code VARCHAR(50),
              business_address TEXT,
              date_of_incorporation DATE,
              number_of_partners INT,
              authorized_signatory VARCHAR(255),
              partnership_pan_url VARCHAR(500),
              partnership_deed_url VARCHAR(500),
              gstin_document_url VARCHAR(500),
              msme_document_url VARCHAR(500),
              iec_document_url VARCHAR(500),
              sales_bills_url VARCHAR(500),
              purchase_bills_url VARCHAR(500),
              authorized_letter_url VARCHAR(500),
              rent_agreement_url VARCHAR(500),
              electricity_bill_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'company':
          createTableQuery = `
            CREATE TABLE \`company\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              pan_number VARCHAR(20),
              business_description TEXT,
              business_type VARCHAR(100),
              cin VARCHAR(50),
              gstin VARCHAR(50),
              msme_udhyam VARCHAR(50),
              iec_code VARCHAR(50),
              startup_reg_no VARCHAR(100),
              business_address TEXT,
              incorporation_date DATE,
              website VARCHAR(255),
              company_email VARCHAR(100),
              number_of_directors INT,
              number_of_shareholders INT,
              authorized_signatory VARCHAR(255),
              authorized_shares_count INT,
              authorized_shares_face_value DECIMAL(15,2),
              paidup_shares_count INT,
              paidup_shares_face_value DECIMAL(15,2),
              shareholding_data JSON,
              partner_data JSON,
              pan_document_url VARCHAR(500),
              moa_url VARCHAR(500),
              gstin_document_url VARCHAR(500),
              msme_document_url VARCHAR(500),
              iec_document_url VARCHAR(500),
              sales_bills_url VARCHAR(500),
              purchase_bills_url VARCHAR(500),
              auth_letter_url VARCHAR(500),
              rent_agreement_url VARCHAR(500),
              electricity_bill_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'individual':
          createTableQuery = `
            CREATE TABLE \`individual\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              pan_number VARCHAR(20),
              mobile_number VARCHAR(15),
              email VARCHAR(100),
              address TEXT,
              aadhaar_number VARCHAR(20),
              pan_document_url VARCHAR(500),
              aadhaar_document_url VARCHAR(500),
              client_photo_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'huf':
          createTableQuery = `
            CREATE TABLE \`huf\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              pan_number VARCHAR(20),
              mobile_number VARCHAR(15),
              email VARCHAR(100),
              address TEXT,
              aadhaar_number VARCHAR(20),
              entity_name VARCHAR(255),
              business_description TEXT,
              business_type VARCHAR(100),
              gstin VARCHAR(50),
              msme_udhyam VARCHAR(50),
              iec_code VARCHAR(50),
              business_address TEXT,
              partner_details JSON,
              rent_agreement_url VARCHAR(500),
              electricity_bill_url VARCHAR(500),
              gstin_document_url VARCHAR(500),
              msme_document_url VARCHAR(500),
              iec_document_url VARCHAR(500),
              sales_bills_url VARCHAR(500),
              purchase_bills_url VARCHAR(500),
              huf_deed_url VARCHAR(500),
              pan_document_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'audit':
          createTableQuery = `
            CREATE TABLE \`audit\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              pan_number VARCHAR(20) NOT NULL,
              name VARCHAR(255) NOT NULL,
              firm_name VARCHAR(255),
              financial_year VARCHAR(20),
              tax_audit_report_url VARCHAR(500),
              balance_sheet_url VARCHAR(500),
              itr_v_url VARCHAR(500),
              computation_chart_url VARCHAR(500),
              form_26as_url VARCHAR(500),
              engagement_letter_url VARCHAR(500),
              appointment_letter_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'itr':
          createTableQuery = `
            CREATE TABLE \`itr\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              pan_number VARCHAR(20) NOT NULL,
              name VARCHAR(255) NOT NULL,
              financial_year VARCHAR(20),
              itr_form_url VARCHAR(500),
              form_26as_url VARCHAR(500),
              itr_v_url VARCHAR(500),
              computation_chart_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'due_dates':
          createTableQuery = `
            CREATE TABLE \`due_dates\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              name VARCHAR(255) NOT NULL,
              type VARCHAR(100),
              description TEXT,
              pan_number VARCHAR(20),
              issue_date DATE,
              expiry_date DATE,
              remaining_days INT,
              updated_by INT,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'visiting_cards':
          createTableQuery = `
            CREATE TABLE \`visiting_cards\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              company_name VARCHAR(255) NOT NULL,
              contact_person VARCHAR(255),
              mobile_number VARCHAR(15),
              email VARCHAR(100),
              business_description TEXT,
              address TEXT,
              city VARCHAR(100),
              state VARCHAR(100),
              pincode VARCHAR(10),
              website VARCHAR(255),
              visiting_card_url VARCHAR(500),
              other_documents JSON,
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'family_groups':
          createTableQuery = `
            CREATE TABLE \`family_groups\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              group_name VARCHAR(255) NOT NULL UNIQUE,
              description TEXT,
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        case 'operations':
          createTableQuery = `
            CREATE TABLE \`operations\` (
              id INT AUTO_INCREMENT PRIMARY KEY,
              operation_type VARCHAR(100) NOT NULL,
              description TEXT,
              details JSON,
              status VARCHAR(50),
              family_group VARCHAR(100),
              created_by INT,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
          `;
          break;

        default:
          throw new Error(`Unknown table type: ${tableName}`);
      }

      await connection.execute(createTableQuery);
      console.log(`✅ Table ${tableName} created successfully`);
    } else {
      console.log(`✅ Table ${tableName} already exists`);
    }
  } catch (error) {
    console.error(`❌ Error creating table ${tableName}:`, error);
    throw error;
  }
};

// Get all client/entity names from all work panel tables
router.get('/clients/all', async (req, res) => {
  let connection;
  try {
    console.log('🔍 Fetching all client/entity names from work panel databases');
    
    const tables = ['proprietorship', 'firm', 'company', 'individual', 'huf'];
    
    // Ensure all tables exist
    for (const table of tables) {
      await createTableIfNotExists(req.companyPool, table);
    }
    
    connection = await req.companyPool.getConnection();
    
    // Query to get all client/entity names from different tables
    const query = `
      -- Get from proprietorship (client_name as name)
      SELECT 
        id,
        client_name as name,
        'proprietorship' as form_type,
        'client' as type,
        pan_number,
        created_at
      FROM \`proprietorship\`
      WHERE client_name IS NOT NULL AND client_name != ''
      
      UNION ALL
      
      -- Get from firm (name as name)
      SELECT 
        id,
        name,
        'firm' as form_type,
        'firm' as type,
        pan_number,
        created_at
      FROM \`firm\`
      WHERE name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Get from company (name as name)
      SELECT 
        id,
        name,
        'company' as form_type,
        'company' as type,
        pan_number,
        created_at
      FROM \`company\`
      WHERE name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Get from individual (name as name)
      SELECT 
        id,
        name,
        'individual' as form_type,
        'individual' as type,
        pan_number,
        created_at
      FROM \`individual\`
      WHERE name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Get from huf (name as name)
      SELECT 
        id,
        name,
        'huf' as form_type,
        'huf' as type,
        pan_number,
        created_at
      FROM \`huf\`
      WHERE name IS NOT NULL AND name != ''
      
      -- Also get entity_name from proprietorship
      UNION ALL
      
      SELECT 
        id,
        entity_name as name,
        'proprietorship_entity' as form_type,
        'entity' as type,
        pan_number,
        created_at
      FROM \`proprietorship\`
      WHERE entity_name IS NOT NULL AND entity_name != ''
      
      -- Also get entity_name from huf
      UNION ALL
      
      SELECT 
        id,
        entity_name as name,
        'huf_entity' as form_type,
        'entity' as type,
        pan_number,
        created_at
      FROM \`huf\`
      WHERE entity_name IS NOT NULL AND entity_name != ''
      
      ORDER BY name ASC
    `;
    
    const [results] = await connection.execute(query);
    
    // Filter out duplicates (same name from multiple sources)
    const uniqueNames = [];
    const seenNames = new Set();
    
    results.forEach(item => {
      if (!seenNames.has(item.name)) {
        seenNames.add(item.name);
        uniqueNames.push(item);
      }
    });
    
    console.log(`✅ Found ${results.length} names, ${uniqueNames.length} unique names`);
    
    res.json({
      success: true,
      data: uniqueNames,
      count: uniqueNames.length,
      message: `Retrieved ${uniqueNames.length} unique client/entity names`
    });
    
  } catch (error) {
    console.error('❌ Error fetching client entities:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      message: 'Failed to fetch client entities'
    });
  } finally {
    if (connection) connection.release();
  }
});

// Search client/entities by name or PAN
router.get('/clients/search', async (req, res) => {
  let connection;
  try {
    const { q } = req.query;
    
    if (!q || q.trim() === '') {
      return res.json({ success: true, data: [] });
    }
    
    console.log(`🔍 Searching client/entities for: "${q}"`);
    
    const searchTerm = `%${q}%`;
    
    const tables = ['proprietorship', 'firm', 'company', 'individual', 'huf'];
    
    for (const table of tables) {
      await createTableIfNotExists(req.companyPool, table);
    }
    
    connection = await req.companyPool.getConnection();
    
    const query = `
      -- Search in proprietorship client_name
      SELECT 
        id,
        client_name as name,
        'proprietorship' as form_type,
        'client' as type,
        pan_number,
        created_at
      FROM \`proprietorship\`
      WHERE client_name LIKE ?
        AND client_name IS NOT NULL AND client_name != ''
      
      UNION ALL
      
      -- Search in proprietorship entity_name
      SELECT 
        id,
        entity_name as name,
        'proprietorship_entity' as form_type,
        'entity' as type,
        pan_number,
        created_at
      FROM \`proprietorship\`
      WHERE entity_name LIKE ?
        AND entity_name IS NOT NULL AND entity_name != ''
      
      UNION ALL
      
      -- Search in firm name
      SELECT 
        id,
        name,
        'firm' as form_type,
        'firm' as type,
        pan_number,
        created_at
      FROM \`firm\`
      WHERE name LIKE ?
        AND name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Search in company name
      SELECT 
        id,
        name,
        'company' as form_type,
        'company' as type,
        pan_number,
        created_at
      FROM \`company\`
      WHERE name LIKE ?
        AND name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Search in individual name
      SELECT 
        id,
        name,
        'individual' as form_type,
        'individual' as type,
        pan_number,
        created_at
      FROM \`individual\`
      WHERE name LIKE ?
        AND name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Search in huf name
      SELECT 
        id,
        name,
        'huf' as form_type,
        'huf' as type,
        pan_number,
        created_at
      FROM \`huf\`
      WHERE name LIKE ?
        AND name IS NOT NULL AND name != ''
      
      UNION ALL
      
      -- Search in huf entity_name
      SELECT 
        id,
        entity_name as name,
        'huf_entity' as form_type,
        'entity' as type,
        pan_number,
        created_at
      FROM \`huf\`
      WHERE entity_name LIKE ?
        AND entity_name IS NOT NULL AND entity_name != ''
      
      ORDER BY name ASC
      LIMIT 50
    `;
    
    const [results] = await connection.execute(query, 
      Array(8).fill(searchTerm) // 8 placeholders for the UNION query
    );
    
    // Filter out duplicates
    const uniqueNames = [];
    const seenNames = new Set();
    
    results.forEach(item => {
      if (!seenNames.has(item.name)) {
        seenNames.add(item.name);
        uniqueNames.push(item);
      }
    });
    
    console.log(`✅ Found ${results.length} matches, ${uniqueNames.length} unique matches`);
    
    res.json({
      success: true,
      data: uniqueNames,
      count: uniqueNames.length
    });
    
  } catch (error) {
    console.error('❌ Error searching client entities:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      message: 'Failed to search client entities'
    });
  } finally {
    if (connection) connection.release();
  }
});

// Get all family groups
router.get('/family-groups/all', async (req, res) => {
  let connection;
  try {
    console.log('📋 Fetching all family groups');

    await createTableIfNotExists(req.companyPool, 'family_groups');
    connection = await req.companyPool.getConnection();

    const query = `
      SELECT 
        id,
        group_name,
        description,
        created_by,
        created_at,
        updated_at
      FROM \`family_groups\` 
      ORDER BY group_name ASC
    `;

    const [groups] = await connection.execute(query);
    console.log(`✅ Found ${groups.length} family groups`);

    res.json({
      success: true,
      data: groups,
      count: groups.length
    });
  } catch (error) {
    console.error('❌ Error fetching family groups:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch family groups',
      details: error.message
    });
  } finally {
    if (connection) connection.release();
  }
});

// Get all family groups with entity counts
router.get('/family-groups/with-counts', async (req, res) => {
  let connection;
  try {
    console.log('📋 Fetching all family groups with entity counts');

    const tables = ['family_groups', 'proprietorship', 'firm', 'company', 'individual', 'huf', 'audit', 'itr', 'due_dates', 'visiting_cards'];

    for (const table of tables) {
      await createTableIfNotExists(req.companyPool, table);
    }

    connection = await req.companyPool.getConnection();

    const query = `
      SELECT 
        fg.id,
        fg.group_name,
        fg.description,
        fg.created_by,
        fg.created_at,
        fg.updated_at,
        (SELECT COUNT(*) FROM \`proprietorship\` p WHERE p.family_group = fg.group_name) as proprietorship_count,
        (SELECT COUNT(*) FROM \`firm\` f WHERE f.family_group = fg.group_name) as firm_count,
        (SELECT COUNT(*) FROM \`company\` c WHERE c.family_group = fg.group_name) as company_count,
        (SELECT COUNT(*) FROM \`individual\` i WHERE i.family_group = fg.group_name) as individual_count,
        (SELECT COUNT(*) FROM \`huf\` h WHERE h.family_group = fg.group_name) as huf_count,
        (SELECT COUNT(*) FROM \`audit\` a WHERE a.family_group = fg.group_name) as audit_count,
        (SELECT COUNT(*) FROM \`itr\` it WHERE it.family_group = fg.group_name) as itr_count,
        (SELECT COUNT(*) FROM \`due_dates\` dd WHERE dd.family_group = fg.group_name) as due_dates_count,
        (SELECT COUNT(*) FROM \`visiting_cards\` vc WHERE vc.family_group = fg.group_name) as visiting_cards_count
      FROM \`family_groups\` fg
      ORDER BY fg.group_name ASC
    `;

    const [groups] = await connection.execute(query);

    const groupsWithTotals = groups.map(group => {
      const total =
        (group.proprietorship_count || 0) +
        (group.firm_count || 0) +
        (group.company_count || 0) +
        (group.individual_count || 0) +
        (group.huf_count || 0) +
        (group.audit_count || 0) +
        (group.itr_count || 0) +
        (group.due_dates_count || 0) +
        (group.visiting_cards_count || 0);

      return {
        ...group,
        total_entities: total
      };
    });

    console.log(`✅ Found ${groupsWithTotals.length} family groups with entity counts`);

    res.json({
      success: true,
      data: groupsWithTotals,
      count: groupsWithTotals.length
    });
  } catch (error) {
    console.error('❌ Error fetching family groups with counts:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch family groups',
      details: error.message
    });
  } finally {
    if (connection) connection.release();
  }
});

// Helper function to get all document URLs for an entry
const getDocumentUrlsForEntry = (entry, formType) => {
  const documentUrls = [];
  
  const documentFieldMaps = {
    proprietorship: [
      { field: 'pan_document_url', name: 'PAN Document' },
      { field: 'aadhaar_document_url', name: 'Aadhaar Document' },
      { field: 'gstin_document_url', name: 'GSTIN Document' },
      { field: 'msme_document_url', name: 'MSME Document' },
      { field: 'iec_document_url', name: 'IEC Document' },
      { field: 'sales_bills_url', name: 'Sales Bills' },
      { field: 'purchase_bills_url', name: 'Purchase Bills' },
      { field: 'client_photo_url', name: 'Client Photo' },
      { field: 'rent_agreement_url', name: 'Rent Agreement' },
      { field: 'electricity_bill_url', name: 'Electricity Bill' }
    ],
    firm: [
      { field: 'partnership_pan_url', name: 'Partnership PAN' },
      { field: 'partnership_deed_url', name: 'Partnership Deed' },
      { field: 'gstin_document_url', name: 'GSTIN Document' },
      { field: 'msme_document_url', name: 'MSME Document' },
      { field: 'iec_document_url', name: 'IEC Document' },
      { field: 'sales_bills_url', name: 'Sales Bills' },
      { field: 'purchase_bills_url', name: 'Purchase Bills' },
      { field: 'authorized_letter_url', name: 'Authorized Letter' },
      { field: 'rent_agreement_url', name: 'Rent Agreement' },
      { field: 'electricity_bill_url', name: 'Electricity Bill' }
    ],
    company: [
      { field: 'pan_document_url', name: 'PAN Document' },
      { field: 'moa_url', name: 'MOA Document' },
      { field: 'gstin_document_url', name: 'GSTIN Document' },
      { field: 'msme_document_url', name: 'MSME Document' },
      { field: 'iec_document_url', name: 'IEC Document' },
      { field: 'sales_bills_url', name: 'Sales Bills' },
      { field: 'purchase_bills_url', name: 'Purchase Bills' },
      { field: 'auth_letter_url', name: 'Authorization Letter' },
      { field: 'rent_agreement_url', name: 'Rent Agreement' },
      { field: 'electricity_bill_url', name: 'Electricity Bill' }
    ],
    individual: [
      { field: 'pan_document_url', name: 'PAN Document' },
      { field: 'aadhaar_document_url', name: 'Aadhaar Document' },
      { field: 'client_photo_url', name: 'Client Photo' }
    ],
    huf: [
      { field: 'rent_agreement_url', name: 'Rent Agreement' },
      { field: 'electricity_bill_url', name: 'Electricity Bill' },
      { field: 'gstin_document_url', name: 'GSTIN Document' },
      { field: 'msme_document_url', name: 'MSME Document' },
      { field: 'iec_document_url', name: 'IEC Document' },
      { field: 'sales_bills_url', name: 'Sales Bills' },
      { field: 'purchase_bills_url', name: 'Purchase Bills' },
      { field: 'huf_deed_url', name: 'HUF Deed' },
      { field: 'pan_document_url', name: 'PAN Document' }
    ],
    audit: [
      { field: 'tax_audit_report_url', name: 'Tax Audit Report' },
      { field: 'balance_sheet_url', name: 'Balance Sheet' },
      { field: 'itr_v_url', name: 'ITR-V' },
      { field: 'computation_chart_url', name: 'Computation Chart' },
      { field: 'form_26as_url', name: 'Form 26AS' },
      { field: 'engagement_letter_url', name: 'Engagement Letter' },
      { field: 'appointment_letter_url', name: 'Appointment Letter' }
    ],
    itr: [
      { field: 'itr_form_url', name: 'ITR Form' },
      { field: 'form_26as_url', name: 'Form 26AS' },
      { field: 'itr_v_url', name: 'ITR-V' },
      { field: 'computation_chart_url', name: 'Computation Chart' }
    ],
    visiting_cards: [
      { field: 'visiting_card_url', name: 'Visiting Card' }
    ]
  };

  const fieldMap = documentFieldMaps[formType] || [];
  
  // Add main documents
  fieldMap.forEach(({ field, name }) => {
    if (entry[field]) {
      documentUrls.push({
        url: entry[field],
        name: `${name}${getFileExtension(entry[field])}`,
        type: 'main'
      });
    }
  });

  // Process other documents - handle both string and parsed array
  let otherDocs = [];
  if (entry.other_documents) {
    try {
      if (typeof entry.other_documents === 'string') {
        otherDocs = JSON.parse(entry.other_documents);
      } else if (Array.isArray(entry.other_documents)) {
        otherDocs = entry.other_documents;
      }
      
      console.log(`📁 Processing ${otherDocs.length} other documents for ZIP`);
      
      if (Array.isArray(otherDocs)) {
        otherDocs.forEach((doc, index) => {
          if (doc.fileUrl) {
            const extension = getFileExtension(doc.fileUrl);
            const docName = doc.name || `Other Document ${index + 1}`;
            documentUrls.push({
              url: doc.fileUrl,
              name: `${docName}${extension}`,
              type: 'other'
            });
            console.log(`✅ Added other document to ZIP: ${docName}${extension}`);
          } else {
            console.log(`⚠️ Other document ${doc.name} has no fileUrl`);
          }
        });
      }
    } catch (error) {
      console.error('❌ Error processing other documents for download:', error);
    }
  }

  console.log(`📦 Total documents for ZIP: ${documentUrls.length} (${documentUrls.filter(d => d.type === 'main').length} main, ${documentUrls.filter(d => d.type === 'other').length} other)`);
  return documentUrls;
};

// Helper function to get file extension from URL
const getFileExtension = (url) => {
  if (!url) return '';
  const filename = url.split('/').pop() || '';
  const extensionMatch = filename.match(/\.([a-zA-Z0-9]+)(\?.*)?$/);
  return extensionMatch ? `.${extensionMatch[1]}` : '';
};

const sanitizeFilename = (filename) => {
  return filename.replace(/[^a-zA-Z0-9.-]/g, '_');
};

// Admin get all entries
router.get('/:formType/all', async (req, res) => {
  let connection;
  try {
    const { formType } = req.params;

    console.log(`📋 Admin fetching all entries for: ${formType}`);

    await createTableIfNotExists(req.companyPool, formType);
    connection = await req.companyPool.getConnection();

    const query = `SELECT * FROM \`${formType}\` ORDER BY created_at DESC`;

    const [entries] = await connection.execute(query);
    console.log(`✅ Admin found ${entries.length} entries for ${formType}`);

    res.json(entries);
  } catch (error) {
    console.error('❌ Admin error fetching entries:', error);
    res.status(500).json({ error: 'Failed to fetch entries', details: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// Admin delete any entry
router.delete('/:formType/:id/admin', async (req, res) => {
  let connection;
  try {
    const { formType, id } = req.params;

    console.log(`🗑️ Admin deleting ${formType} entry: ${id}`);

    connection = await req.companyPool.getConnection();
    const [result] = await connection.execute(
      `DELETE FROM \`${formType}\` WHERE id = ?`,
      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Entry not found' });
    }

    console.log(`✅ Admin deleted ${formType} entry ${id}`);
    res.json({ message: 'Entry deleted successfully by admin', id: parseInt(id) });
  } catch (error) {
    console.error('❌ Admin error deleting entry:', error);
    res.status(500).json({ error: 'Failed to delete entry', details: error.message });
  } finally {
    if (connection) connection.release();
  }
});

const getAbsoluteFilePath = (urlPath) => {
  if (!urlPath) return null;
  
  // Extract filename from URL
  const filename = path.basename(urlPath);
  
  // Determine which folder the file is in based on URL pattern
  if (urlPath.includes('/documents/')) {
    return path.join(UPLOADS_BASE_PATH, 'documents', filename);
  } else if (urlPath.includes('/work-panel/')) {
    return path.join(WORK_PANEL_PATH, filename);
  } else if (urlPath.includes('/profile-photos/')) {
    return path.join(UPLOADS_BASE_PATH, 'profile-photos', filename);
  } else {
    // Default to work-panel if path doesn't specify
    return path.join(WORK_PANEL_PATH, filename);
  }
};

// Update the download endpoint to use network paths
router.get('/download/:formType/:id', async (req, res) => {
  let connection;
  try {
    const { formType, id } = req.params;
    
    console.log(`📥 ZIP Download request for ${formType} entry: ${id}`);
    
    connection = await req.companyPool.getConnection();
    const [entries] = await connection.execute(
      `SELECT * FROM \`${formType}\` WHERE id = ?`,
      [id]
    );

    if (entries.length === 0) {
      return res.status(404).json({ error: 'Entry not found' });
    }

    const entry = entries[0];
    
    // Parse JSON fields including other_documents
    const jsonFields = ['other_documents', 'shareholding_data', 'partner_data', 'partner_details', 'details'];
    jsonFields.forEach(field => {
      if (entry[field]) {
        try {
          if (typeof entry[field] === 'string') {
            entry[field] = JSON.parse(entry[field]);
          }
        } catch (e) {
          console.error(`Error parsing ${field}:`, e);
          entry[field] = [];
        }
      } else {
        entry[field] = [];
      }
    });

    // Get all document URLs for this entry
    const documentUrls = getDocumentUrlsForEntry(entry, formType);
    
    console.log(`📁 Found ${documentUrls.length} total documents for ZIP download`);
    
    if (documentUrls.length === 0) {
      return res.status(404).json({ error: 'No documents found for this entry' });
    }

    // Get client name for folder structure
    const clientName = entry.client_name || entry.name || entry.company_name || entry.group_name || 'documents';
    const safeClientName = sanitizeFilename(clientName);
    const filename = `${safeClientName}_Documents.zip`;
    
    // Set response headers
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    // Create archiver
    const archive = archiver('zip', {
      zlib: { level: 9 }
    });

    // Handle archive events
    archive.on('warning', (err) => {
      if (err.code === 'ENOENT') {
        console.warn('Archive warning:', err);
      } else {
        throw err;
      }
    });

    archive.on('error', (err) => {
      console.error('Archive error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to create archive', details: err.message });
      }
    });

    // Count successful files
    let filesAdded = 0;

    // Pipe archive to response
    archive.pipe(res);

    // Add each document to the archive using network paths
    const addFilePromises = documentUrls.map(async (doc) => {
      try {
        if (doc.url) {
          // Get absolute file path from URL
          const absolutePath = getAbsoluteFilePath(doc.url);
          
          if (absolutePath && fs.existsSync(absolutePath)) {
            const safeDocName = sanitizeFilename(doc.name);
            const fileExtension = getFileExtension(doc.url);
            const fullFileName = `${safeDocName}${fileExtension}`;
            const zipPath = `${safeClientName}/${fullFileName}`;
            
            // Add file to archive from network location
            archive.file(absolutePath, { name: zipPath });
            filesAdded++;
            console.log(`✅ Added to ZIP: ${zipPath} from ${absolutePath}`);
          } else {
            console.warn(`⚠️ File not found: ${absolutePath || doc.url}`);
          }
        }
      } catch (fileError) {
        console.error(`❌ Error adding file ${doc.name}:`, fileError);
      }
    });

    // Wait for all file operations to complete
    await Promise.all(addFilePromises);

    // Check if any files were added
    if (filesAdded === 0) {
      if (!res.headersSent) {
        return res.status(404).json({ error: 'No valid files found to download' });
      }
    }

    console.log(`✅ Added ${filesAdded} files to ZIP archive from network storage`);

    // Finalize the archive
    archive.finalize();

    // Handle archive completion
    archive.on('end', () => {
      console.log(`✅ Successfully created ZIP archive for ${formType} entry ${id} with ${filesAdded} files`);
    });

  } catch (error) {
    console.error('❌ Error creating ZIP download:', error);
    if (!res.headersSent) {
      res.status(500).json({ 
        error: 'Failed to create download',
        details: error.message 
      });
    }
  } finally {
    if (connection) connection.release();
  }
});

const processFormSubmission = (req) => {
  const { formType, familyGroup, ...formData } = req.body;
  const files = req.files;

  console.log(`📝 Processing ${formType} form submission`);
  console.log('Form data keys:', Object.keys(formData));
  console.log('Files uploaded:', files ? Object.keys(files) : 'No files');

  let parsedData = {};
  
  // Process all form fields, converting empty strings to null
  Object.keys(formData).forEach(key => {
    try {
      if (typeof formData[key] === 'string' && 
          (formData[key].startsWith('[') || formData[key].startsWith('{'))) {
        parsedData[key] = JSON.parse(formData[key]);
      } else {
        // Convert empty strings to null for database consistency
        parsedData[key] = formData[key] === '' ? null : formData[key];
      }
    } catch (e) {
      parsedData[key] = formData[key] === '' ? null : formData[key];
    }
  });

  const documentUrls = {};
  const fileFieldMaps = {
    proprietorship: {
      pan: 'pan_document_url',
      aadhaar: 'aadhaar_document_url',
      gstin: 'gstin_document_url',
      msme: 'msme_document_url',
      iec: 'iec_document_url',
      salesBills: 'sales_bills_url',
      purchaseBills: 'purchase_bills_url',
      clientPhoto: 'client_photo_url',
      rentAgreement: 'rent_agreement_url',
      electricityBill: 'electricity_bill_url'
    },
    firm: {
      partnershipPan: 'partnership_pan_url',
      partnershipDeed: 'partnership_deed_url',
      gstin: 'gstin_document_url',
      msme: 'msme_document_url',
      iec: 'iec_document_url',
      salesBills: 'sales_bills_url',
      purchaseBills: 'purchase_bills_url',
      authorizedLetter: 'authorized_letter_url',
      rentAgreement: 'rent_agreement_url',
      electricityBill: 'electricity_bill_url'
    },
    company: {
      pan: 'pan_document_url',
      moa: 'moa_url',
      gstin: 'gstin_document_url',
      msme: 'msme_document_url',
      iec: 'iec_document_url',
      salesBills: 'sales_bills_url',
      purchaseBills: 'purchase_bills_url',
      authLetter: 'auth_letter_url',
      rentAgreement: 'rent_agreement_url',
      electricityBill: 'electricity_bill_url'
    },
    individual: {
      pan: 'pan_document_url',
      aadhaar: 'aadhaar_document_url',
      clientPhoto: 'client_photo_url'
    },
    huf: {
      rentAgreement: 'rent_agreement_url',
      electricityBill: 'electricity_bill_url',
      gstin: 'gstin_document_url',
      msme: 'msme_document_url',
      iec: 'iec_document_url',
      salesBills: 'sales_bills_url',
      purchaseBills: 'purchase_bills_url',
      hufDeed: 'huf_deed_url',
      pan: 'pan_document_url'
    },
    audit: {
      taxAuditReport: 'tax_audit_report_url',
      balanceSheet: 'balance_sheet_url',
      itrV: 'itr_v_url',
      computationChart: 'computation_chart_url',
      form26as: 'form_26as_url',
      engagementLetter: 'engagement_letter_url',
      appointmentLetter: 'appointment_letter_url'
    },
    itr: {
      itrForm: 'itr_form_url',
      form26as: 'form_26as_url',
      itrV: 'itr_v_url',
      computationChart: 'computation_chart_url'
    },
    visiting_cards: {
      visitingCard: 'visiting_card_url'
    }
  };

  const fileFieldMap = fileFieldMaps[formType] || {};

  // Initialize all document URLs to null first
  Object.values(fileFieldMap).forEach(dbFieldName => {
    documentUrls[dbFieldName] = null;
  });

  // Then set the ones that have files
  if (files) {
    for (const [fieldName, dbFieldName] of Object.entries(fileFieldMap)) {
      if (files[fieldName] && files[fieldName][0]) {
        const file = files[fieldName][0];
        documentUrls[dbFieldName] = `/uploads/work-panel/${file.filename}`;
        console.log(`✅ ${fieldName} stored: ${documentUrls[dbFieldName]}`);
      }
    }
  }

  // Process familyGroup - ensure it's a single string
  let processedFamilyGroup = familyGroup || null;
  if (Array.isArray(processedFamilyGroup)) {
    processedFamilyGroup = processedFamilyGroup[0] || null;
  }
  if (processedFamilyGroup === '') {
    processedFamilyGroup = null;
  }

  // ENHANCED: Process other documents with better handling for existing documents
  let otherDocumentsData = [];
  
  // First, check if we have existing other_documents from the edit request
  if (parsedData.other_documents && typeof parsedData.other_documents === 'string') {
    try {
      // This handles the case where existing other_documents are sent as a string
      const existingDocs = JSON.parse(parsedData.other_documents);
      if (Array.isArray(existingDocs)) {
        otherDocumentsData = existingDocs;
        console.log(`📁 Loaded ${existingDocs.length} existing other documents from request`);
      }
    } catch (error) {
      console.error('❌ Error parsing existing other_documents:', error);
    }
  }
  
  // Then process new other documents if provided
  if (parsedData.otherDocuments) {
    try {
      const otherDocs = Array.isArray(parsedData.otherDocuments) 
        ? parsedData.otherDocuments 
        : JSON.parse(parsedData.otherDocuments);
      
      if (Array.isArray(otherDocs)) {
        const processedOtherDocs = [];
        
        for (const doc of otherDocs) {
          let fileUrl = doc.fileUrl || null;
          
          // Check for newly uploaded files
          if (files && files.otherDocuments) {
            const uploadedFile = files.otherDocuments.find(f => {
              return f.originalname.includes(doc.id) || 
                     (doc.fileName && f.originalname.includes(doc.fileName)) ||
                     (doc.name && f.originalname.toLowerCase().includes(doc.name.toLowerCase()));
            });
            
            if (uploadedFile) {
              fileUrl = `/uploads/work-panel/${uploadedFile.filename}`;
              console.log(`✅ Other document "${doc.name}" stored: ${fileUrl}`);
            }
          }
          
          // Only include documents that have at least a name or fileUrl
          if ((doc.name && doc.name.trim() !== '') || fileUrl) {
            processedOtherDocs.push({
              id: doc.id || Date.now().toString(),
              name: doc.name?.trim() || `Document ${processedOtherDocs.length + 1}`,
              description: doc.description || null,
              fileName: doc.fileName || null,
              fileUrl: fileUrl,
              fileSize: doc.fileSize || null,
              fileType: doc.fileType || null,
              uploadedAt: doc.uploadedAt || new Date().toISOString(),
              uploaded: !!fileUrl
            });
          }
        }
        
        // Merge with existing documents, avoiding duplicates
        const existingDocIds = new Set(otherDocumentsData.map(doc => doc.id));
        const newDocs = processedOtherDocs.filter(doc => !existingDocIds.has(doc.id));
        otherDocumentsData = [...otherDocumentsData, ...newDocs];
        
        console.log(`📁 Merged other documents: ${otherDocumentsData.length} total (${newDocs.length} new)`);
      }
    } catch (error) {
      console.error('❌ Error processing other documents:', error);
    }
  }

  // Process JSON fields and ensure empty arrays are stored as empty arrays, not null
  const jsonFields = ['shareholdingData', 'partnerData', 'partnerDetails', 'dueDateEntries'];
  jsonFields.forEach(field => {
    if (parsedData[field]) {
      try {
        if (typeof parsedData[field] === 'string') {
          parsedData[field] = JSON.parse(parsedData[field]);
        }
        // Ensure it's always an array, even if empty
        if (!Array.isArray(parsedData[field])) {
          parsedData[field] = [];
        }
      } catch (e) {
        console.error(`Error parsing ${field}:`, e);
        parsedData[field] = [];
      }
    } else {
      parsedData[field] = [];
    }
  });

  console.log('📊 Processed form data:', {
    formType,
    familyGroup: processedFamilyGroup,
    otherDocumentsCount: otherDocumentsData.length,
    otherDocuments: otherDocumentsData,
    documentUrls: Object.keys(documentUrls).filter(key => documentUrls[key])
  });

  return {
    formType,
    parsedData,
    documentUrls,
    otherDocumentsData: otherDocumentsData.length > 0 ? JSON.stringify(otherDocumentsData) : null,
    familyGroup: processedFamilyGroup
  };
};

// Helper function to build insert query
const buildInsertQuery = (formType, data, documentUrls, otherDocuments, familyGroup, userId) => {
  const baseQueries = {
    proprietorship: {
      query: `
        INSERT INTO \`proprietorship\` (
          client_name, pan_number, mobile_number, email, address,
          entity_name, business_description, business_type, gstin, msme_udhyam, iec_code, business_address,
          din_number, shareholding_data, partner_data,
          pan_document_url, aadhaar_document_url, gstin_document_url, msme_document_url, iec_document_url,
          sales_bills_url, purchase_bills_url, client_photo_url, rent_agreement_url, electricity_bill_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.pan, data.mobile, data.email, data.address,
        data.entityName, data.businessDescription, data.businessType, data.gstin, data.msme, data.iec, data.businessAddress,
        data.din, JSON.stringify(data.shareholdingData || []), JSON.stringify(data.partnerData || []),
        documentUrls.pan_document_url, documentUrls.aadhaar_document_url, documentUrls.gstin_document_url, 
        documentUrls.msme_document_url, documentUrls.iec_document_url, documentUrls.sales_bills_url, 
        documentUrls.purchase_bills_url, documentUrls.client_photo_url, documentUrls.rent_agreement_url, 
        documentUrls.electricity_bill_url, otherDocuments, familyGroup, userId
      ]
    },

    firm: {
      query: `
        INSERT INTO \`firm\` (
          name, pan_number, business_description, business_type, gstin, msme_udhyam, iec_code, business_address,
          date_of_incorporation, number_of_partners, authorized_signatory,
          partnership_pan_url, partnership_deed_url, gstin_document_url, msme_document_url, iec_document_url,
          sales_bills_url, purchase_bills_url, authorized_letter_url, rent_agreement_url, electricity_bill_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.pan, data.businessDescription, data.businessType, data.gstin, data.msme, data.iec, data.businessAddress,
        data.dateOfIncorporation, data.numberOfPartners, data.authorizedSignatory,
        documentUrls.partnership_pan_url, documentUrls.partnership_deed_url, documentUrls.gstin_document_url,
        documentUrls.msme_document_url, documentUrls.iec_document_url, documentUrls.sales_bills_url,
        documentUrls.purchase_bills_url, documentUrls.authorized_letter_url, documentUrls.rent_agreement_url,
        documentUrls.electricity_bill_url, otherDocuments, familyGroup, userId
      ]
    },

    family_groups: {
      query: `
        INSERT INTO \`family_groups\` (
          group_name, description, created_by
        ) VALUES (?, ?, ?)
      `,
      values: [
        data.groupName || null,
        data.description || null,
        userId
      ]
    },

    company: {
      query: `
        INSERT INTO \`company\` (
          name, pan_number, business_description, business_type, cin, gstin, msme_udhyam, iec_code, startup_reg_no,
          business_address, incorporation_date, website, company_email, number_of_directors, number_of_shareholders,
          authorized_signatory, authorized_shares_count, authorized_shares_face_value, paidup_shares_count, paidup_shares_face_value,
          shareholding_data, partner_data,
          pan_document_url, moa_url, gstin_document_url, msme_document_url, iec_document_url,
          sales_bills_url, purchase_bills_url, auth_letter_url, rent_agreement_url, electricity_bill_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.pan, data.businessDescription, data.businessType, data.cin, data.gstin, data.msme, data.iec, data.startupRegNo,
        data.businessAddress, data.incorporationDate, data.website, data.companyEmail, data.numberOfDirectors, data.numberOfShareholders,
        data.authorizedSignatory, data.authorizedSharesCount, data.authorizedSharesFaceValue, data.paidupSharesCount, data.paidupSharesFaceValue,
        JSON.stringify(data.shareholdingData || []), JSON.stringify(data.partnerData || []),
        documentUrls.pan_document_url, documentUrls.moa_url, documentUrls.gstin_document_url, documentUrls.msme_document_url,
        documentUrls.iec_document_url, documentUrls.sales_bills_url, documentUrls.purchase_bills_url, documentUrls.auth_letter_url,
        documentUrls.rent_agreement_url, documentUrls.electricity_bill_url, otherDocuments, familyGroup, userId
      ]
    },

    individual: {
      query: `
        INSERT INTO \`individual\` (
          name, pan_number, mobile_number, email, address, aadhaar_number,
          pan_document_url, aadhaar_document_url, client_photo_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.pan, data.mobile, data.email, data.address, data.aadhaar,
        documentUrls.pan_document_url, documentUrls.aadhaar_document_url, documentUrls.client_photo_url,
        otherDocuments, familyGroup, userId
      ]
    },

    huf: {
      query: `
        INSERT INTO \`huf\` (
          name, pan_number, mobile_number, email, address, aadhaar_number,
          entity_name, business_description, business_type, gstin, msme_udhyam, iec_code, business_address,
          partner_details,
          rent_agreement_url, electricity_bill_url, gstin_document_url, msme_document_url, iec_document_url,
          sales_bills_url, purchase_bills_url, huf_deed_url, pan_document_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.pan, data.mobile, data.email, data.address, data.aadhaar,
        data.entityName, data.businessDescription, data.businessType, data.gstin, data.msme, data.iec, data.businessAddress,
        JSON.stringify(data.partnerDetails || []),
        documentUrls.rent_agreement_url, documentUrls.electricity_bill_url, documentUrls.gstin_document_url,
        documentUrls.msme_document_url, documentUrls.iec_document_url, documentUrls.sales_bills_url,
        documentUrls.purchase_bills_url, documentUrls.huf_deed_url, documentUrls.pan_document_url,
        otherDocuments, familyGroup, userId
      ]
    },

    audit: {
      query: `
        INSERT INTO \`audit\` (
          pan_number, name, firm_name, financial_year,
          tax_audit_report_url, balance_sheet_url, itr_v_url, computation_chart_url,
          form_26as_url, engagement_letter_url, appointment_letter_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.pan, data.name, data.firmName, data.financialYear,
        documentUrls.tax_audit_report_url, documentUrls.balance_sheet_url, documentUrls.itr_v_url,
        documentUrls.computation_chart_url, documentUrls.form_26as_url, documentUrls.engagement_letter_url,
        documentUrls.appointment_letter_url, otherDocuments, familyGroup, userId
      ]
    },

    itr: {
      query: `
        INSERT INTO \`itr\` (
          pan_number, name, financial_year,
          itr_form_url, form_26as_url, itr_v_url, computation_chart_url,
          other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.pan, data.name, data.financialYear,
        documentUrls.itr_form_url, documentUrls.form_26as_url, documentUrls.itr_v_url,
        documentUrls.computation_chart_url, otherDocuments, familyGroup, userId
      ]
    },

    due_dates: {
      query: `
        INSERT INTO \`due_dates\` (
          name, type, description, pan_number, issue_date, expiry_date, remaining_days, updated_by, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.name, data.type, data.description, data.pan, data.issueDate, data.expiryDate,
        data.remainingDays || Math.ceil((new Date(data.expiryDate) - new Date()) / (1000 * 60 * 60 * 24)),
        userId, familyGroup, userId
      ]
    },

    visiting_cards: {
      query: `
        INSERT INTO \`visiting_cards\` (
          company_name, contact_person, mobile_number, email, business_description, address,
          city, state, pincode, website, visiting_card_url, other_documents, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.companyName, data.contactPerson, data.mobile, data.email, data.businessDescription, data.address,
        data.city, data.state, data.pincode, data.website, documentUrls.visiting_card_url,
        otherDocuments, familyGroup, userId
      ]
    },

    operations: {
      query: `
        INSERT INTO \`operations\` (
          operation_type, description, details, status, family_group, created_by
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      values: [
        data.operationType, data.description, 
        JSON.stringify({
          startDate: data.startDate || null,
          endDate: data.endDate || null,
          priority: data.priority || 'medium',
          assignedTo: data.assignedTo || null
        }),
        data.status || 'pending',
        familyGroup,
        userId
      ]
    }
  };

  return baseQueries[formType] || baseQueries.proprietorship;
};

const sanitizeValues = (values) => {
  return values.map(value => {
    if (value === undefined || value === '') {
      return null;
    }
    if (Array.isArray(value)) {
      return value.length > 0 ? JSON.stringify(value) : null;
    }
    if (typeof value === 'object' && value !== null) {
      return Object.keys(value).length > 0 ? JSON.stringify(value) : null;
    }
    if (typeof value === 'string' && value.startsWith('[') && value.endsWith(']')) {
      // Already a JSON string array
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) && parsed.length > 0 ? value : null;
      } catch {
        return value; // Return as is if can't parse
      }
    }
    if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
      // Already a JSON string object
      try {
        const parsed = JSON.parse(value);
        return Object.keys(parsed).length > 0 ? value : null;
      } catch {
        return value; // Return as is if can't parse
      }
    }
    return value;
  });
};

// UPDATED handleFormSubmission FUNCTION
const handleFormSubmission = async (req, res, isUpdate = false, entryId = null) => {
  let connection;
  try {
    const { formType, parsedData, documentUrls, otherDocumentsData, familyGroup } = processFormSubmission(req);

    console.log(`📝 ${isUpdate ? 'Updating' : 'Submitting'} ${formType} form:`, {
      entryId,
      dataKeys: Object.keys(parsedData),
      files: Object.keys(documentUrls),
      isUpdate,
      formType
    });

    // Validate required fields
    const requiredFields = {
      proprietorship: ['name'],
      firm: ['name'],
      company: ['name'],
      individual: ['name'],
      huf: ['name'],
      audit: ['pan', 'name'],
      itr: ['pan', 'name'],
      due_dates: ['name'],
      visiting_cards: ['companyName'],
      family_groups: ['groupName'],
      operations: ['operationType']
    };

    const required = requiredFields[formType] || ['name'];
    for (const field of required) {
      if (!parsedData[field] || !parsedData[field].toString().trim()) {
        return res.status(400).json({ error: `${field} is required` });
      }
    }

    // Create table if not exists
    await createTableIfNotExists(req.companyPool, formType);

    try {
      connection = await req.companyPool.getConnection();
      console.log(`✅ Database connection established for ${formType}`);
    } catch (connectionError) {
      console.error('❌ Database connection failed:', connectionError);
      return res.status(500).json({
        error: 'Database connection failed',
        details: connectionError.message
      });
    }

    // Fetch existing entry data for updates to preserve unchanged fields
    let existingEntry = null;
    if (isUpdate && entryId) {
      try {
        const [existingEntries] = await connection.execute(
          `SELECT * FROM \`${formType}\` WHERE id = ?`,
          [entryId]
        );
        
        if (existingEntries.length > 0) {
          existingEntry = existingEntries[0];
          console.log(`📋 Loaded existing ${formType} entry data for update:`, existingEntry);
        } else {
          console.warn(`⚠️ No existing entry found for ${formType} ID ${entryId}`);
        }
      } catch (fetchError) {
        console.error(`❌ Error fetching existing ${formType} entry:`, fetchError);
        // Continue without existing data - will use only new data
      }
    }

    // Use different query building for update vs insert
    let query, values;
    
    if (isUpdate && entryId) {
      // Use UPDATE query for existing entries with partial updates
      const updateData = buildUpdateQuery(
        formType, parsedData, documentUrls, otherDocumentsData, familyGroup, req.user.id, entryId, existingEntry
      );
      query = updateData.query;
      values = updateData.values;
      
      console.log(`🔄 Building UPDATE query for ${formType} entry ${entryId} with partial updates`);
    } else {
      // Use INSERT query for new entries
      const insertData = buildInsertQuery(
        formType, parsedData, documentUrls, otherDocumentsData, familyGroup, req.user.id
      );
      query = insertData.query;
      values = insertData.values;
      
      console.log(`🆕 Building INSERT query for new ${formType} entry`);
    }

    console.log(`💾 ${isUpdate ? 'Updating' : 'Inserting'} into ${formType}`);
    console.log('Query:', query);
    console.log('Raw values before sanitization:', values);

    // SANITIZE VALUES - Convert undefined to null
    const sanitizedValues = sanitizeValues(values);
    console.log('Sanitized values after sanitization:', sanitizedValues);

    // Validate that no undefined values remain
    const hasUndefined = sanitizedValues.some(val => val === undefined);
    if (hasUndefined) {
      throw new Error('Found undefined values in query parameters after sanitization');
    }

    const [result] = await connection.execute(query, sanitizedValues);

    const successMessage = isUpdate ? 'updated' : 'submitted';
    const resultId = isUpdate ? entryId : result.insertId;

    console.log(`✅ ${formType} form ${successMessage} successfully, ID: ${resultId}`);

    res.json({
      message: `Form ${successMessage} successfully`,
      id: parseInt(resultId),
      formType: formType,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error(`❌ Error ${isUpdate ? 'updating' : 'submitting'} form:`, error);
    console.error('Error stack:', error.stack);

    // Handle specific error for family_groups duplicate
    if (error.code === 'ER_DUP_ENTRY' && formType === 'family_groups') {
      return res.status(400).json({
        error: `Family group with name "${parsedData.groupName}" already exists. Please choose a different name.`,
        details: 'Duplicate group name',
        code: error.code
      });
    }

    res.status(500).json({
      error: `Failed to ${isUpdate ? 'update' : 'submit'} form`,
      details: error.message,
      sqlMessage: error.sqlMessage,
      code: error.code,
      errno: error.errno
    });
  } finally {
    if (connection) {
      connection.release();
      console.log('✅ Database connection released');
    }
  }
};

// Submit work panel form
router.post('/submit', upload.fields([
  { name: 'pan', maxCount: 1 },
  { name: 'aadhaar', maxCount: 1 },
  { name: 'gstin', maxCount: 1 },
  { name: 'msme', maxCount: 1 },
  { name: 'iec', maxCount: 1 },
  { name: 'salesBills', maxCount: 1 },
  { name: 'purchaseBills', maxCount: 1 },
  { name: 'clientPhoto', maxCount: 1 },
  { name: 'rentAgreement', maxCount: 1 },
  { name: 'electricityBill', maxCount: 1 },
  { name: 'partnershipPan', maxCount: 1 },
  { name: 'partnershipDeed', maxCount: 1 },
  { name: 'authorizedLetter', maxCount: 1 },
  { name: 'moa', maxCount: 1 },
  { name: 'authLetter', maxCount: 1 },
  { name: 'hufDeed', maxCount: 1 },
  { name: 'taxAuditReport', maxCount: 1 },
  { name: 'balanceSheet', maxCount: 1 },
  { name: 'itrV', maxCount: 1 },
  { name: 'computationChart', maxCount: 1 },
  { name: 'form26as', maxCount: 1 },
  { name: 'engagementLetter', maxCount: 1 },
  { name: 'appointmentLetter', maxCount: 1 },
  { name: 'itrForm', maxCount: 1 },
  { name: 'visitingCard', maxCount: 1 },
  { name: 'otherDocuments', maxCount: 10 }
]), async (req, res) => {
  await handleFormSubmission(req, res, false);
});

// Update work panel entry
router.put('/update/:formType/:id', upload.fields([
  { name: 'pan', maxCount: 1 },
  { name: 'aadhaar', maxCount: 1 },
  { name: 'gstin', maxCount: 1 },
  { name: 'msme', maxCount: 1 },
  { name: 'iec', maxCount: 1 },
  { name: 'salesBills', maxCount: 1 },
  { name: 'purchaseBills', maxCount: 1 },
  { name: 'clientPhoto', maxCount: 1 },
  { name: 'rentAgreement', maxCount: 1 },
  { name: 'electricityBill', maxCount: 1 },
  { name: 'partnershipPan', maxCount: 1 },
  { name: 'partnershipDeed', maxCount: 1 },
  { name: 'authorizedLetter', maxCount: 1 },
  { name: 'moa', maxCount: 1 },
  { name: 'authLetter', maxCount: 1 },
  { name: 'hufDeed', maxCount: 1 },
  { name: 'taxAuditReport', maxCount: 1 },
  { name: 'balanceSheet', maxCount: 1 },
  { name: 'itrV', maxCount: 1 },
  { name: 'computationChart', maxCount: 1 },
  { name: 'form26as', maxCount: 1 },
  { name: 'engagementLetter', maxCount: 1 },
  { name: 'appointmentLetter', maxCount: 1 },
  { name: 'itrForm', maxCount: 1 },
  { name: 'visitingCard', maxCount: 1 },
  { name: 'otherDocuments', maxCount: 10 }
]), async (req, res) => {
  const { formType, id } = req.params;
  await handleFormSubmission(req, res, true, id);
});

// Get all entries for a form type
router.get('/:formType', async (req, res) => {
  let connection;
  try {
    const { formType } = req.params;

    console.log(`📋 Fetching entries for: ${formType}`);

    await createTableIfNotExists(req.companyPool, formType);
    connection = await req.companyPool.getConnection();

    let query;
    if (formType === 'due_dates') {
      query = `
        SELECT e.*, u.name as created_by_name 
        FROM \`${formType}\` e 
        LEFT JOIN users u ON e.created_by = u.id 
        ORDER BY expiry_date ASC
      `;
    } else {
      query = `
        SELECT e.*, u.name as created_by_name 
        FROM \`${formType}\` e 
        LEFT JOIN users u ON e.created_by = u.id 
        ORDER BY e.created_at DESC
      `;
    }

    const [entries] = await connection.execute(query);
    console.log(`✅ Found ${entries.length} entries for ${formType}`);

    res.json(entries);
  } catch (error) {
    console.error('❌ Error fetching entries:', error);
    res.status(500).json({ error: 'Failed to fetch entries', details: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// Get specific entry
router.get('/:formType/:id', async (req, res) => {
  let connection;
  try {
    const { formType, id } = req.params;
    
    console.log(`🔍 Fetching ${formType} entry: ${id}`);
    
    connection = await req.companyPool.getConnection();
    const [entries] = await connection.execute(
      `SELECT * FROM \`${formType}\` WHERE id = ?`,
      [id]
    );

    if (entries.length === 0) {
      return res.status(404).json({ error: 'Entry not found' });
    }

    const entry = entries[0];
    
    // Parse JSON fields - FIXED: Properly handle other_documents
    const jsonFields = ['other_documents', 'shareholding_data', 'partner_data', 'partner_details', 'details'];
    jsonFields.forEach(field => {
      if (entry[field]) {
        try {
          // Handle both stringified JSON and already parsed objects
          if (typeof entry[field] === 'string') {
            entry[field] = JSON.parse(entry[field]);
          }
          // Ensure it's always an array for other_documents
          if (field === 'other_documents' && !Array.isArray(entry[field])) {
            entry[field] = [];
          }
        } catch (e) {
          console.error(`❌ Error parsing ${field}:`, e);
          entry[field] = field === 'other_documents' ? [] : {};
        }
      } else {
        entry[field] = field === 'other_documents' ? [] : {};
      }
    });

    console.log(`✅ Loaded ${formType} entry ${id} with ${entry.other_documents?.length || 0} other documents`);
    res.json(entry);
  } catch (error) {
    console.error('❌ Error fetching entry:', error);
    res.status(500).json({ error: 'Failed to fetch entry', details: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// Delete entry
router.delete('/:formType/:id', async (req, res) => {
  let connection;
  try {
    const { formType, id } = req.params;

    console.log(`🗑️ Deleting ${formType} entry: ${id}`);

    connection = await req.companyPool.getConnection();
    const [result] = await connection.execute(
      `DELETE FROM \`${formType}\` WHERE id = ?`,
      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Entry not found' });
    }

    console.log(`✅ Deleted ${formType} entry ${id}`);
    res.json({ message: 'Entry deleted successfully', id: parseInt(id) });
  } catch (error) {
    console.error('❌ Error deleting entry:', error);
    res.status(500).json({ error: 'Failed to delete entry', details: error.message });
  } finally {
    if (connection) connection.release();
  }
});

// Serve uploaded files
router.use('/uploads', express.static('uploads'));

// Error handling
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      error: 'File upload error',
      details: error.message
    });
  }

  console.error('❌ Unhandled error:', error);
  res.status(500).json({
    error: 'Internal server error',
    details: error.message
  });
});

export default router;