// back/routes/simpleExpenses.js
import express from 'express';
import { switchCompanyDatabase } from '../middleware/companyAuth.js';
import authenticateToken from '../middleware/auth.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';

const router = express.Router();

// Apply middleware
router.use(switchCompanyDatabase);
router.use(authenticateToken);

// Simple GET endpoint to check data
router.get('/test', async (req, res) => {
  try {
    console.log('🔍 Testing expense system...');
    
    // First, check if expenses table exists
    const [tables] = await req.companyPool.execute(
      "SHOW TABLES LIKE 'expenses'"
    );
    
    if (tables.length === 0) {
      return res.json({
        success: false,
        message: 'Expenses table does not exist',
        action: 'Run database initialization'
      });
    }
    
    // Try to get count of expenses
    const [countResult] = await req.companyPool.execute(
      'SELECT COUNT(*) as total FROM expenses'
    );
    
    // Get some sample expenses
    const [expenses] = await req.companyPool.execute(`
      SELECT e.*, u.name as user_name_full
      FROM expenses e
      LEFT JOIN users u ON e.user_id = u.id
      ORDER BY e.created_at DESC
      LIMIT 10
    `);
    
    res.json({
      success: true,
      tableExists: true,
      totalExpenses: countResult[0].total,
      sampleExpenses: expenses,
      message: 'Expense system is working'
    });
    
  } catch (error) {
    console.error('❌ Expense test error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
      sql: error.sql
    });
  }
});

// Simple GET all expenses
router.get('/', async (req, res) => {
  try {
    console.log('📋 Fetching all expenses...');
    
    // Simple query without complex filters first
    const [expenses] = await req.companyPool.execute(`
      SELECT e.*, 
             u.name as user_name_full,
             u.email as user_email,
             eb.current_balance
      FROM expenses e
      LEFT JOIN users u ON e.user_id = u.id
      LEFT JOIN user_expense_balances eb ON e.user_id = eb.user_id
      ORDER BY e.expense_date DESC, e.created_at DESC
    `);
    
    console.log(`✅ Found ${expenses.length} expenses`);
    
    res.json({
      success: true,
      expenses,
      count: expenses.length
    });
    
  } catch (error) {
    console.error('❌ Error fetching expenses:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch expenses',
      details: error.message,
      sqlMessage: error.sqlMessage
    });
  }
});

// Create a test expense
router.post('/test-create', async (req, res) => {
  try {
    const currentUser = req.user;
    
    const testExpense = {
      user_id: currentUser.id,
      user_name: currentUser.name,
      expense_date: new Date().toISOString().split('T')[0],
      category: 'Travel',
      description: 'Test expense for system verification',
      amount: 100.50,
      status: 'pending'
    };
    
    const [result] = await req.companyPool.execute(`
      INSERT INTO expenses 
      (user_id, user_name, expense_date, category, description, amount, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      testExpense.user_id,
      testExpense.user_name,
      testExpense.expense_date,
      testExpense.category,
      testExpense.description,
      testExpense.amount,
      testExpense.status
    ]);
    
    // Initialize user balance if not exists
    try {
      await req.companyPool.execute(`
        INSERT IGNORE INTO user_expense_balances 
        (user_id, user_name, current_balance)
        VALUES (?, ?, 0)
      `, [currentUser.id, currentUser.name]);
    } catch (balanceError) {
      console.log('Balance init warning:', balanceError.message);
    }
    
    res.json({
      success: true,
      message: 'Test expense created',
      expenseId: result.insertId,
      expense: testExpense
    });
    
  } catch (error) {
    console.error('❌ Error creating test expense:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create test expense',
      details: error.message
    });
  }
});

export default router;