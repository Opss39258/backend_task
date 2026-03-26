// back/utils/databaseInitializer.js - PRODUCTION READY
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

const baseDbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '123',
  acquireTimeout: 60000,
  timeout: 60000,
  reconnect: true
};

export const initializeDatabase = async () => {
  let connection;
  try {
    console.log('🔄 Initializing database system...');
    console.log(`📊 Database Host: ${baseDbConfig.host}`);
    
    // Create connection without specific database
    connection = await mysql.createConnection(baseDbConfig);
    console.log('✅ Base database connection established');

    // Create task_master database if it doesn't exist
    await connection.execute(`CREATE DATABASE IF NOT EXISTS \`task_master\``);
    console.log('✅ Task Master database ensured');

    // Close connection
    await connection.end();

    // Now connect to the task_master database
    connection = await mysql.createConnection({
      ...baseDbConfig,
      database: 'task_master'
    });
    console.log('✅ Connected to task_master database');


    // Add these table creation queries to your existing database initialization

// user_activity_logs table

    // Create company_details table
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS company_details (
        CompanyID VARCHAR(50) PRIMARY KEY,
        CompanyName VARCHAR(255) NOT NULL UNIQUE,
        PasswordHash VARCHAR(255) NOT NULL,
        DatabaseName VARCHAR(100) UNIQUE NOT NULL,
        CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, 
        Status ENUM('active', 'inactive') DEFAULT 'active',
        INDEX idx_company_name (CompanyName),
        INDEX idx_database_name (DatabaseName),
        INDEX idx_status (Status)
      )
    `);
    console.log('✅ Company details table created/verified');

    // Create system_logs table for tracking
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS system_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        level ENUM('info', 'warn', 'error') DEFAULT 'info',
        message TEXT NOT NULL,
        module VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('✅ System logs table created/verified');

    // Log the initialization
    await connection.execute(
      'INSERT INTO system_logs (level, message, module) VALUES (?, ?, ?)',
      ['info', 'Database system initialized successfully', 'database-initializer']
    );

    console.log('🎉 Database initialization completed successfully!');
    return true;

  } catch (error) {
    console.error('❌ Database initialization failed:', error.message);
    
    // Try to log the error if possible
    if (connection) {
      try {
        await connection.execute(
          'INSERT INTO system_logs (level, message, module) VALUES (?, ?, ?)',
          ['error', `Database initialization failed: ${error.message}`, 'database-initializer']
        );
      } catch (logError) {
        console.error('❌ Failed to log error:', logError.message);
      }
    }
    
    throw error;
  } finally {
    if (connection) {
      await connection.end();
    }
  }
};