const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { authenticateToken } = require('../middleware/auth');

// Get all family groups
router.get('/family-groups/all', authenticateToken, async (req, res) => {
  try {
    console.log('📋 Fetching all family groups for company:', req.company.databaseName);
    
    const query = 'SELECT * FROM family_groups ORDER BY created_at DESC';
    
    const [results] = await req.companyDb.execute(query);
    
    console.log(`✅ Found ${results.length} family groups`);
    
    res.json({
      success: true,
      data: results,
      message: `Retrieved ${results.length} family groups`
    });
    
  } catch (error) {
    console.error('❌ Database error fetching family groups:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      message: 'Failed to fetch family groups'
    });
  }
});

// Get family groups with entity counts
router.get('/family-groups/with-counts', authenticateToken, async (req, res) => {
  try {
    console.log('📋 Fetching family groups with counts for company:', req.company.databaseName);
    
    const query = `
      SELECT 
        fg.*,
        COUNT(DISTINCT p.id) as proprietorship_count,
        COUNT(DISTINCT f.id) as firm_count,
        COUNT(DISTINCT c.id) as company_count,
        COUNT(DISTINCT i.id) as individual_count,
        COUNT(DISTINCT h.id) as huf_count
      FROM family_groups fg
      LEFT JOIN proprietorships p ON p.family_group = fg.group_name
      LEFT JOIN firms f ON f.family_group = fg.group_name
      LEFT JOIN companies c ON c.family_group = fg.group_name
      LEFT JOIN individuals i ON i.family_group = fg.group_name
      LEFT JOIN hufs h ON h.family_group = fg.group_name
      GROUP BY fg.id
      ORDER BY fg.created_at DESC
    `;
    
    const [results] = await req.companyDb.execute(query);
    
    console.log(`✅ Found ${results.length} family groups with counts`);
    
    res.json({
      success: true,
      data: results,
      message: `Retrieved ${results.length} family groups with entity counts`
    });
    
  } catch (error) {
    console.error('❌ Database error fetching family groups with counts:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      message: 'Failed to fetch family groups with counts'
    });
  }
});

module.exports = router;