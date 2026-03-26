// back/setup-expense-quick.js
import mysql from 'mysql2/promise';
import fs from 'fs';

async function setup() {
  const connection = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '123',
    database: 'kgrs02_task_db'
  });

  console.log('📊 Setting up expense tables...');

  try {
    // Read and execute the schema
    const schema = `
      -- Drop tables if they exist
      DROP TABLE IF EXISTS expense_reimbursements;
      DROP TABLE IF EXISTS expense_allocations;
      DROP TABLE IF EXISTS user_expense_balances;
      DROP TABLE IF EXISTS expenses;
      DROP TABLE IF EXISTS expense_categories;

      -- Create expense_categories table
      CREATE TABLE expense_categories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        category_name VARCHAR(100) NOT NULL UNIQUE,
        description VARCHAR(500),
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- Create expenses table
      CREATE TABLE expenses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        user_name VARCHAR(255) NOT NULL,
        expense_date DATE NOT NULL,
        category VARCHAR(100) NOT NULL,
        description TEXT NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        receipt_url VARCHAR(500),
        status ENUM('pending', 'approved', 'rejected', 'paid') DEFAULT 'pending',
        reviewed_by INT NULL,
        reviewed_at TIMESTAMP NULL,
        payment_date DATE NULL,
        payment_reference VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );

      -- Create user_expense_balances table
      CREATE TABLE user_expense_balances (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL UNIQUE,
        user_name VARCHAR(255) NOT NULL,
        total_allocated DECIMAL(10,2) DEFAULT 0,
        total_spent DECIMAL(10,2) DEFAULT 0,
        total_reimbursed DECIMAL(10,2) DEFAULT 0,
        current_balance DECIMAL(10,2) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      );

      -- Insert default categories
      INSERT INTO expense_categories (category_name) VALUES 
      ('Travel'),
      ('Meals & Entertainment'),
      ('Office Supplies'),
      ('Client Meetings'),
      ('Transportation'),
      ('Accommodation'),
      ('Training & Development'),
      ('Software & Tools'),
      ('Internet & Phone'),
      ('Miscellaneous');

      -- Insert test data for admin user (ID: 1)
      INSERT INTO expenses (user_id, user_name, expense_date, category, description, amount, status) VALUES
      (1, 'Company Admin', CURDATE(), 'Travel', 'Taxi fare to client meeting', 250.00, 'pending'),
      (1, 'Company Admin', CURDATE(), 'Meals & Entertainment', 'Client lunch meeting', 1200.00, 'approved'),
      (1, 'Company Admin', DATE_SUB(CURDATE(), INTERVAL 2 DAY), 'Office Supplies', 'Printer cartridges', 850.00, 'paid');

      -- Initialize admin balance
      INSERT INTO user_expense_balances (user_id, user_name, total_allocated, total_spent, current_balance) 
      VALUES (1, 'Company Admin', 5000.00, 2300.00, 2700.00)
      ON DUPLICATE KEY UPDATE 
        total_allocated = 5000.00,
        total_spent = 2300.00,
        current_balance = 2700.00;
    `;

    // Execute each statement separately
    const statements = schema.split(';').filter(stmt => stmt.trim());
    
    for (const statement of statements) {
      if (statement.trim()) {
        await connection.execute(statement);
        console.log('✅ Executed:', statement.substring(0, 50) + '...');
      }
    }

    console.log('🎉 Expense tables created with test data!');
    
  } catch (error) {
    console.error('❌ Setup failed:', error.message);
  } finally {
    await connection.end();
  }
}

setup();