// back/services/misReportService.js - UPDATED WITH PDF LINKS
import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Import jsPDF properly
let jsPDF;
try {
  jsPDF = (await import('jspdf')).default;
  console.log('✅ jsPDF loaded successfully');
} catch (error) {
  console.error('❌ Failed to load jsPDF:', error);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

class MISReportService {
  constructor() {
    this.reportsDir = path.join(__dirname, '../reports');
    this.baseUrl = process.env.BASE_URL || 'https://tasktrackerjaydeep.netlify.app';
    this.ensureReportsDirectory();
  }

  ensureReportsDirectory() {
    if (!fs.existsSync(this.reportsDir)) {
      fs.mkdirSync(this.reportsDir, { recursive: true });
      console.log('✅ Created reports directory');
    }
  }

  // Get connection pool for a database
  getConnectionPool(databaseName) {
    return mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      
      database: databaseName,
      connectionLimit: 5
    });
  }

  // Get all company databases
  async getAllCompanyDatabases() {
    try {
      const mainPool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      
        database: 'task_master'
      });

      const [companies] = await mainPool.execute(
        'SELECT DatabaseName, CompanyName FROM company_details WHERE Status = "active"'
      );
      
      await mainPool.end();
      return companies;
    } catch (error) {
      console.error('❌ Error fetching company databases:', error);
      return [];
    }
  }

  // Get today's MIS data for a company
  async getTodayMISData(companyDatabase) {
    const pool = this.getConnectionPool(companyDatabase);
    const today = new Date().toISOString().split('T')[0];

    try {
      // Get MIS entries for today
      const [misEntries] = await pool.execute(`
        SELECT 
          me.*,
          u.name as userName,
          u.mobile,
          u.email,
          u.role
        FROM mis_entries me
        LEFT JOIN users u ON me.userId = u.id
        WHERE me.date = ?
        ORDER BY u.name
      `, [today]);

      // Get users who didn't submit MIS today
      const [allUsers] = await pool.execute(`
        SELECT id, name, mobile, email, role, status
        FROM users 
        WHERE role = 'user' AND status = 'active' AND mobile IS NOT NULL
      `);

      const [usersWithMIS] = await pool.execute(
        'SELECT DISTINCT userId FROM mis_entries WHERE date = ?',
        [today]
      );

      const usersWithMISSet = new Set(usersWithMIS.map(entry => entry.userId));
      const usersWithoutMIS = allUsers.filter(user => !usersWithMISSet.has(user.id));

      // Calculate total hours worked
      const totalHours = misEntries.reduce((sum, entry) => {
        return sum + (parseFloat(entry.hoursWorked) || this.calculateHoursFromServices(entry));
      }, 0);

      return {
        misEntries,
        usersWithoutMIS,
        totalUsers: allUsers.length,
        totalHours: totalHours,
        date: today
      };
    } catch (error) {
      console.error(`❌ Error fetching MIS data for ${companyDatabase}:`, error);
      return { misEntries: [], usersWithoutMIS: [], totalUsers: 0, totalHours: 0, date: today };
    } finally {
      await pool.end();
    }
  }

  // Calculate hours from service items
  calculateHoursFromServices(entry) {
    if (entry.hoursWorked && entry.hoursWorked > 0) {
      return parseFloat(entry.hoursWorked);
    }
    
    if (entry.serviceItems && entry.serviceItems.length > 0) {
      return entry.serviceItems.reduce((total, service) => {
        return total + (parseFloat(service.hours) || 0);
      }, 0);
    }
    
    return 0;
  }

  // Generate PDF report for a company
  async generatePDFReport(companyData, companyName) {
    try {
      if (!jsPDF) {
        throw new Error('jsPDF not available');
      }

      const { misEntries, usersWithoutMIS, totalUsers, totalHours, date } = companyData;
      const formattedDate = new Date(date).toLocaleDateString('en-IN', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });

      // Create new PDF document
      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 20;
      let yPosition = 20;

      // Title Section
      doc.setFontSize(18);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(0, 0, 0);
      doc.text('DAILY MIS SUMMARY REPORT', pageWidth / 2, yPosition, { align: 'center' });
      yPosition += 10;

      // Company and Date
      doc.setFontSize(12);
      doc.setFont('helvetica', 'normal');
      doc.text(`Company: ${companyName}`, margin, yPosition);
      doc.text(`Date: ${formattedDate}`, pageWidth - margin - 50, yPosition);
      yPosition += 15;

      // Summary Statistics Box
      doc.setFillColor(240, 240, 240);
      doc.rect(margin, yPosition, pageWidth - 40, 30, 'F');
      
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('SUMMARY STATISTICS', margin + 5, yPosition + 8);
      
      doc.setFont('helvetica', 'normal');
      doc.text(`Total Users: ${totalUsers}`, margin + 10, yPosition + 16);
      doc.text(`MIS Submitted: ${misEntries.length}`, margin + 10, yPosition + 22);
      doc.text(`Pending Submission: ${usersWithoutMIS.length}`, pageWidth / 2, yPosition + 16);
      doc.text(`Total Hours: ${totalHours.toFixed(1)}`, pageWidth / 2, yPosition + 22);
      
      const completionRate = totalUsers > 0 ? ((misEntries.length / totalUsers) * 100).toFixed(1) : 0;
      doc.text(`Completion Rate: ${completionRate}%`, pageWidth - margin - 60, yPosition + 16);
      
      yPosition += 40;

      // Users who submitted MIS
      if (misEntries.length > 0) {
        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('MIS SUBMITTED TODAY:', margin, yPosition);
        yPosition += 8;

        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        
        misEntries.forEach((entry, index) => {
          if (yPosition > 250) {
            doc.addPage();
            yPosition = 20;
          }

          const hoursWorked = entry.hoursWorked || this.calculateHoursFromServices(entry);
          
          // User name and hours
          doc.setFont('helvetica', 'bold');
          doc.text(`${index + 1}. ${entry.userName} - ${hoursWorked.toFixed(1)} hours`, margin + 5, yPosition);
          yPosition += 5;
          
          // Services
          if (entry.services) {
            doc.setFont('helvetica', 'normal');
            const servicesText = doc.splitTextToSize(`Services: ${entry.services}`, pageWidth - margin - 25);
            doc.text(servicesText, margin + 10, yPosition);
            yPosition += servicesText.length * 4;
          }
          
          // Description
          if (entry.description) {
            const descText = doc.splitTextToSize(`Work: ${entry.description}`, pageWidth - margin - 25);
            doc.text(descText, margin + 10, yPosition);
            yPosition += descText.length * 4;
          }
          
          // Achievements
          if (entry.achievements) {
            const achieveText = doc.splitTextToSize(`Achievements: ${entry.achievements}`, pageWidth - margin - 25);
            doc.text(achieveText, margin + 10, yPosition);
            yPosition += achieveText.length * 4;
          }
          
          yPosition += 3;
        });
        yPosition += 10;
      }

      // Users who didn't submit MIS
      if (usersWithoutMIS.length > 0) {
        if (yPosition > 200) {
          doc.addPage();
          yPosition = 20;
        }

        doc.setFontSize(12);
        doc.setFont('helvetica', 'bold');
        doc.text('PENDING MIS SUBMISSION:', margin, yPosition);
        yPosition += 8;

        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        
        usersWithoutMIS.forEach((user, index) => {
          if (yPosition > 270) {
            doc.addPage();
            yPosition = 20;
          }
          
          doc.text(`${index + 1}. ${user.name} - ${user.mobile || 'No mobile'}`, margin + 5, yPosition);
          yPosition += 5;
        });
      }

      // Footer
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFontSize(8);
      doc.setFont('helvetica', 'italic');
      doc.setTextColor(100, 100, 100);
      doc.text(`Generated by TaskMaster System on ${new Date().toLocaleString()}`, pageWidth / 2, pageHeight - 10, { align: 'center' });

      // Save PDF file
      const filename = `MIS_Report_${companyName.replace(/\s+/g, '_')}_${date.replace(/-/g, '')}.pdf`;
      const filePath = path.join(this.reportsDir, filename);
      
      // Save the PDF
      doc.save(filePath);
      
      console.log(`✅ PDF report generated: ${filename}`);
      return { 
        filePath, 
        filename, 
        fileBuffer: doc.output('arraybuffer'),
        success: true,
        downloadUrl: `${this.baseUrl}/reports/download/${filename}`
      };

    } catch (error) {
      console.error('❌ Error generating PDF report:', error);
      // Fallback to text report
      return await this.generateTextReport(companyData, companyName);
    }
  }

  // Fallback text report generator
  async generateTextReport(companyData, companyName) {
    const { misEntries, usersWithoutMIS, totalUsers, totalHours, date } = companyData;
    const formattedDate = new Date(date).toLocaleDateString('en-IN', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    let reportContent = `DAILY MIS SUMMARY REPORT\n`;
    reportContent += `========================\n\n`;
    reportContent += `Company: ${companyName}\n`;
    reportContent += `Date: ${formattedDate}\n`;
    reportContent += `Generated: ${new Date().toLocaleString()}\n\n`;

    // Summary Statistics
    reportContent += `SUMMARY STATISTICS:\n`;
    reportContent += `──────────────────\n`;
    reportContent += `Total Users: ${totalUsers}\n`;
    reportContent += `MIS Submitted: ${misEntries.length}\n`;
    reportContent += `Pending Submission: ${usersWithoutMIS.length}\n`;
    reportContent += `Total Hours Worked: ${totalHours.toFixed(1)}\n`;
    reportContent += `Completion Rate: ${((misEntries.length / totalUsers) * 100).toFixed(1)}%\n\n`;

    // Users who submitted MIS
    if (misEntries.length > 0) {
      reportContent += `MIS SUBMITTED TODAY (${misEntries.length} users):\n`;
      reportContent += `─────────────────────────────────\n`;
      
      misEntries.forEach((entry, index) => {
        const hoursWorked = entry.hoursWorked || this.calculateHoursFromServices(entry);
        reportContent += `${index + 1}. ${entry.userName} - ${hoursWorked.toFixed(1)} hours\n`;
        
        if (entry.services) {
          reportContent += `   Services: ${entry.services}\n`;
        }
        
        if (entry.achievements) {
          reportContent += `   Achievements: ${entry.achievements}\n`;
        }
        
        reportContent += `\n`;
      });
    }

    // Users who didn't submit MIS
    if (usersWithoutMIS.length > 0) {
      reportContent += `PENDING MIS SUBMISSION (${usersWithoutMIS.length} users):\n`;
      reportContent += `──────────────────────────────────\n`;
      
      usersWithoutMIS.forEach((user, index) => {
        reportContent += `${index + 1}. ${user.name} - ${user.mobile || 'No mobile'}\n`;
      });
      reportContent += `\n`;
    }

    reportContent += `---\n`;
    reportContent += `Generated by TaskMaster System\n`;
    reportContent += `Automated Daily Report\n`;

    // Save text file
    const filename = `MIS_Report_${companyName.replace(/\s+/g, '_')}_${date.replace(/-/g, '')}.txt`;
    const filePath = path.join(this.reportsDir, filename);
    
    fs.writeFileSync(filePath, reportContent, 'utf8');
    
    console.log(`✅ Text report generated: ${filename}`);
    return { 
      filePath, 
      filename, 
      fileBuffer: Buffer.from(reportContent, 'utf8'),
      success: true,
      isText: true,
      downloadUrl: `${this.baseUrl}/reports/download/${filename}`
    };
  }

  // Generate WhatsApp message for report with PDF link
  generateReportWhatsAppMessage(companyName, reportData, downloadUrl, isTextReport = false) {
    const { misEntries, usersWithoutMIS, totalUsers, totalHours, date } = reportData;
    const formattedDate = new Date(date).toLocaleDateString('en-IN', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });

    const reportType = isTextReport ? 'Text' : 'PDF';

    return `📊 *Daily MIS Report - ${companyName}*

📅 *Date:* ${formattedDate}

👥 *Team Summary:*
• Total Users: ${totalUsers}
• MIS Submitted: ${misEntries.length}
• Pending: ${usersWithoutMIS.length}
• Total Hours: ${totalHours.toFixed(1)}
• Completion: ${((misEntries.length / totalUsers) * 100).toFixed(1)}%

${usersWithoutMIS.length > 0 ? 
  `⚠️ *Pending Submission:* ${usersWithoutMIS.length} users\n` : 
  `✅ *Great job!* All users submitted MIS today.\n`
}

📎 *Download Full Report:*
${downloadUrl}

📋 The detailed ${reportType} report contains complete breakdown of today's activities, individual user submissions, and pending tasks.

_This is an automated daily report from TaskMaster System_`;
  }

  // Send PDF report via WhatsApp with download link
  async sendPDFReportViaWhatsApp(companyDatabase, companyName) {
    try {
      console.log(`\n📊 Generating report for ${companyName}...`);
      
      // Get today's MIS data
      const misData = await this.getTodayMISData(companyDatabase);
      
      // Generate PDF (falls back to text if PDF fails)
      const reportResult = await this.generatePDFReport(misData, companyName);
      
      // Get all users (including admins) for report distribution
      const pool = this.getConnectionPool(companyDatabase);
      const [allUsers] = await pool.execute(`
        SELECT name, mobile, email, role 
        FROM users 
        WHERE status = 'active' AND mobile IS NOT NULL
        ORDER BY role DESC, name ASC
      `);
      await pool.end();

      if (allUsers.length === 0) {
        console.log(`⚠️ No active users with mobile numbers found in ${companyName}`);
        return { success: false, error: 'No users found' };
      }

      console.log(`📱 Sending ${reportResult.isText ? 'TEXT' : 'PDF'} report to ${allUsers.length} users in ${companyName}`);
      console.log(`🔗 Download URL: ${reportResult.downloadUrl}`);

      const results = [];
      for (const user of allUsers) {
        try {
          const message = this.generateReportWhatsAppMessage(
            companyName, 
            misData, 
            reportResult.downloadUrl, 
            reportResult.isText
          );
          
          // Send WhatsApp message with report download link
          const result = await twilioService.sendWhatsApp(user.mobile, message);
          
          results.push({
            user: user.name,
            role: user.role,
            mobile: user.mobile,
            success: result.success,
            error: result.error,
            sid: result.sid,
            reportType: reportResult.isText ? 'text' : 'pdf',
            downloadUrl: reportResult.downloadUrl
          });

          // Delay between messages to avoid rate limits
          await new Promise(resolve => setTimeout(resolve, 2000));
        } catch (error) {
          results.push({
            user: user.name,
            role: user.role,
            mobile: user.mobile,
            success: false,
            error: error.message
          });
        }
      }

      const successfulSends = results.filter(r => r.success).length;
      console.log(`📊 ${companyName} Report Results: ${successfulSends}/${allUsers.length} sent successfully`);
      console.log(`📄 Report Type: ${reportResult.isText ? 'Text' : 'PDF'}`);

      return {
        success: true,
        company: companyName,
        reportGenerated: true,
        reportType: reportResult.isText ? 'text' : 'pdf',
        reportPath: reportResult.filePath,
        downloadUrl: reportResult.downloadUrl,
        totalUsers: allUsers.length,
        successfulSends: successfulSends,
        results: results,
        reportData: misData
      };

    } catch (error) {
      console.error(`❌ Error sending report for ${companyName}:`, error);
      return {
        success: false,
        company: companyName,
        error: error.message
      };
    }
  }

  // Send daily reports to all companies
  async sendDailyReports() {
    console.log('🕘 09:00 PM - Starting daily MIS report distribution...');
    const startTime = Date.now();

    try {
      const companies = await this.getAllCompanyDatabases();
      console.log(`🏢 Generating reports for ${companies.length} companies`);

      const results = [];
      for (const company of companies) {
        const result = await this.sendPDFReportViaWhatsApp(
          company.DatabaseName, 
          company.CompanyName || company.DatabaseName
        );
        results.push(result);
      }

      const duration = Date.now() - startTime;
      const successfulCompanies = results.filter(r => r.success).length;
      
      console.log(`\n🎉 Daily report distribution completed in ${duration}ms`);
      console.log(`📈 Summary: ${successfulCompanies}/${companies.length} companies processed successfully`);

      // Log report types and download URLs
      const pdfReports = results.filter(r => r.reportType === 'pdf').length;
      const textReports = results.filter(r => r.reportType === 'text').length;
      console.log(`📄 Report Types: ${pdfReports} PDF, ${textReports} Text`);
      
      // Log download URLs for each company
      results.forEach(result => {
        if (result.success) {
          console.log(`🔗 ${result.company}: ${result.downloadUrl}`);
        }
      });

      return {
        success: true,
        platform: 'whatsapp',
        type: 'daily_report',
        companiesProcessed: companies.length,
        successfulCompanies: successfulCompanies,
        pdfReports: pdfReports,
        textReports: textReports,
        results: results,
        duration: duration
      };

    } catch (error) {
      console.error('❌ Error in daily report distribution:', error);
      return {
        success: false,
        platform: 'whatsapp',
        type: 'daily_report',
        error: error.message
      };
    }
  }

  // Method to get report file for download
  async getReportFile(filename) {
    try {
      const filePath = path.join(this.reportsDir, filename);
      
      if (!fs.existsSync(filePath)) {
        return { exists: false, error: 'File not found' };
      }

      const fileStats = fs.statSync(filePath);
      const contentType = filename.endsWith('.pdf') ? 'application/pdf' : 'text/plain';
      
      return {
        filePath,
        filename,
        contentType,
        exists: true,
        size: fileStats.size,
        created: fileStats.birthtime
      };
      
    } catch (error) {
      console.error('❌ Error getting report file:', error);
      return { exists: false, error: error.message };
    }
  }
}

export const misReportService = new MISReportService();