// backend/services/taskScheduler.js - FINAL WORKING VERSION
import cron from 'node-cron';
import mysql from 'mysql2/promise';

class TaskScheduler {
  constructor() {
    this.isRunning = false;
    this.connectionPools = new Map();
    this.cronJobs = [];
    this.lastGenerationTimes = new Map(); 
  }

  // ==================== FIXED: Date Handling ====================
  
  // Convert any date value to YYYY-MM-DD string
  formatDateToString(dateValue) {
    if (!dateValue) return null;
    
    // If it's already a string in YYYY-MM-DD format
    if (typeof dateValue === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      return dateValue;
    }
    
    // If it's a Date object
    if (dateValue instanceof Date) {
      // MySQL2 returns Date objects, convert to YYYY-MM-DD
      const year = dateValue.getFullYear();
      const month = String(dateValue.getMonth() + 1).padStart(2, '0');
      const day = String(dateValue.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    
    // If it's a timestamp
    if (typeof dateValue === 'number') {
      const date = new Date(dateValue);
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    
    // Try to parse as string
    try {
      const date = new Date(dateValue);
      if (!isNaN(date.getTime())) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      }
    } catch (error) {
      console.error(`❌ Error formatting date: ${dateValue}`, error);
    }
    
    return null;
  }

  // Extract day from date string (YYYY-MM-DD format)
  extractDayFromDateString(dateString) {
    if (!dateString) return null;
    
    console.log(`📅 extractDayFromDateString input: ${dateString}, type: ${typeof dateString}`);
    
    // Handle YYYY-MM-DD format directly
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      const day = parseInt(dateString.split('-')[2]);
      console.log(`📅 Direct extraction: ${dateString} → Day: ${day}`);
      return day;
    }
    
    // Try to extract from other formats
    try {
      // If it contains GMT (Date object toString), extract manually
      if (typeof dateString === 'string' && dateString.includes('GMT')) {
        // Format: "Sat Dec 20 2025 00:00:00 GMT+0530"
        const match = dateString.match(/\w+\s+(\w+)\s+(\d+)\s+\d+/);
        if (match && match[2]) {
          const day = parseInt(match[2]);
          console.log(`📅 Extracted from GMT string: ${dateString} → Day: ${day}`);
          return day;
        }
      }
      
      // Try to parse as Date
      const date = new Date(dateString);
      if (!isNaN(date.getTime())) {
        // Use UTC to avoid timezone issues
        const day = date.getUTCDate();
        console.log(`📅 Parsed as Date: ${dateString} → UTC Day: ${day}`);
        return day;
      }
    } catch (error) {
      console.error(`❌ Error extracting day from: ${dateString}`, error);
    }
    
    // Fallback: use current day
    const fallbackDay = new Date().getDate();
    console.log(`⚠️ Using fallback day: ${fallbackDay}`);
    return fallbackDay;
  }

  // Create UTC date from components
  createUTCDate(year, month, day) {
    // Month is 0-indexed in JavaScript
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  }

  // Parse date to get components
  parseDateComponents(dateValue) {
    console.log(`📅 parseDateComponents input: ${dateValue}, type: ${typeof dateValue}`);
    
    // First format to YYYY-MM-DD string
    const dateString = this.formatDateToString(dateValue);
    
    if (!dateString) {
      const now = new Date();
      return {
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        day: now.getDate(),
        date: now
      };
    }
    
    // Parse YYYY-MM-DD format
    const parts = dateString.split('-');
    const year = parseInt(parts[0]);
    const month = parseInt(parts[1]);
    const day = parseInt(parts[2]);
    
    const date = this.createUTCDate(year, month, day);
    
    console.log(`📅 Parsed components: ${dateString} → Year: ${year}, Month: ${month}, Day: ${day}`);
    console.log(`📅 Created UTC date: ${date.toISOString()}`);
    
    return { year, month, day, date };
  }

  // ==================== FIXED: Calculate Next Due Date ====================
  
  calculateNextDueDate(frequency, referenceDate, originalDay = null) {
    console.log(`\n📅 Calculating next due date:`);
    console.log(`   Frequency: ${frequency}`);
    console.log(`   Reference date: ${referenceDate} (type: ${typeof referenceDate})`);
    console.log(`   Original day: ${originalDay}`);
    
    // Parse reference date to get components
    const refComponents = this.parseDateComponents(referenceDate);
    let { year, month, day } = refComponents;
    
    // Use originalDay if provided, otherwise use day from reference date
    const dayToPreserve = (originalDay !== null && originalDay !== undefined) ? 
      originalDay : day;
    
    console.log(`   Starting components: Year=${year}, Month=${month}, Day=${dayToPreserve}`);
    
    // Calculate based on frequency
    switch (frequency) {
      case 'minutely':
        const minDate = new Date(refComponents.date);
        minDate.setUTCMinutes(minDate.getUTCMinutes() + 1);
        return minDate;
        
      case 'hourly':
        const hourDate = new Date(refComponents.date);
        hourDate.setUTCHours(hourDate.getUTCHours() + 1);
        return hourDate;
        
      case 'daily':
        const dailyDate = new Date(refComponents.date);
        dailyDate.setUTCDate(dailyDate.getUTCDate() + 1);
        return dailyDate;
        
      case 'weekly':
        const weeklyDate = new Date(refComponents.date);
        weeklyDate.setUTCDate(weeklyDate.getUTCDate() + 7);
        return weeklyDate;
        
      case 'monthly':
        // Move to next month
        month += 1;
        if (month > 12) {
          month = 1;
          year += 1;
        }
        
        // Get days in target month
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const actualDay = Math.min(dayToPreserve, daysInMonth);
        
        console.log(`   Next month: ${month}/${year}, Days in month: ${daysInMonth}`);
        console.log(`   Using day: ${actualDay} (preserved: ${dayToPreserve})`);
        
        // Create UTC date
        const monthlyDate = this.createUTCDate(year, month, actualDay);
        console.log(`   Result: ${monthlyDate.toISOString().split('T')[0]}`);
        
        return monthlyDate;
        
      case 'quarterly':
        // Move 3 months ahead
        month += 3;
        while (month > 12) {
          month -= 12;
          year += 1;
        }
        
        const daysInQuarterMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const quarterActualDay = Math.min(dayToPreserve, daysInQuarterMonth);
        
        return this.createUTCDate(year, month, quarterActualDay);
        
      case 'half_year':
        // Move 6 months ahead
        month += 6;
        while (month > 12) {
          month -= 12;
          year += 1;
        }
        
        const daysInHalfYearMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const halfYearActualDay = Math.min(dayToPreserve, daysInHalfYearMonth);
        
        return this.createUTCDate(year, month, halfYearActualDay);
        
      case 'yearly':
        // Move to next year
        year += 1;
        
        const daysInYearMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const yearActualDay = Math.min(dayToPreserve, daysInYearMonth);
        
        return this.createUTCDate(year, month, yearActualDay);
        
      default:
        console.log(`   Unknown frequency: ${frequency}, returning current date`);
        return new Date();
    }
  }


// ==================== FIXED: Generate Task Instance ====================
async generateTaskInstance(connection, parentTask, currentDate) {
  try {
    const {
      id: parentId,
      title,
      description,
      party_name,
      assignedTo,
      assignedBy,
      assignedByName,
      priority,
      frequency,
      period,
      next_occurrence,
      dueDate,
      created_by_user
    } = parentTask;

    console.log(`\n🔄 Generating instance for parent ${parentId}:`);
    console.log(`   Frequency: ${frequency}`);
    console.log(`   Parent dueDate: ${dueDate} (type: ${typeof dueDate})`);
    console.log(`   Parent period: ${period}`);

    // Format dates to strings
    const dueDateString = this.formatDateToString(dueDate);
    const parentNextOccurrenceString = this.formatDateToString(next_occurrence);
    
    console.log(`   Formatted dueDate: ${dueDateString}`);

    // Extract day from original due date
    const originalDay = this.extractDayFromDateString(dueDateString);
    console.log(`📌 Original day extracted: ${originalDay} from ${dueDateString}`);

    // ========== FIXED: Calculate instance due date ==========
    let instanceDueDate;
    let instancePeriod;
    
    if (parentNextOccurrenceString) {
      // Use next_occurrence as the base (should be 1st day of current period)
      console.log(`📅 Using next_occurrence as base: ${parentNextOccurrenceString}`);
      
      // Parse the next_occurrence (should be 1st day of period)
      const nextComponents = this.parseDateComponents(parentNextOccurrenceString);
      const year = nextComponents.year;
      const month = nextComponents.month;
      
      // Get days in month for safety
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      
      // Use original day OR 1st if original day doesn't exist in this month
      const actualDay = Math.min(originalDay || 1, daysInMonth);
      
      console.log(`📅 Creating instance date from period start: Year=${year}, Month=${month}, Day=${actualDay}`);
      instanceDueDate = this.createUTCDate(year, month, actualDay);
      
    } else {
      // Calculate from parent's due date (for first generation)
      console.log(`📅 No next_occurrence, calculating from dueDate: ${dueDateString}`);
      instanceDueDate = this.calculateNextDueDate(frequency, dueDateString, originalDay);
    }

    // ========== FIXED: Calculate period for instance ==========
    if (period) {
      instancePeriod = this.calculateNextPeriod(frequency, period);
      console.log(`📅 Instance period calculated: ${instancePeriod} from ${period}`);
    } else {
      // Generate period from instance due date
      const monthName = instanceDueDate.toLocaleString('default', { month: 'long' });
      const year = instanceDueDate.getUTCFullYear();
      instancePeriod = `${monthName} ${year}`;
      console.log(`📅 Generated instance period: ${instancePeriod}`);
    }

    // Format instance due date for database
    const instanceDueDateString = instanceDueDate.toISOString().split('T')[0];
    console.log(`📅 Final instance due date: ${instanceDueDateString}`);

    // Create new task instance
    const [result] = await connection.execute(
      `INSERT INTO tasks (
        title, description, party_name, assignedTo, assignedBy, assignedByName,
        priority, status, dueDate, frequency, is_recurring, parent_task_id,
        created_by_user, generated_month, period, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        title,
        description,
        party_name || null,
        assignedTo,
        assignedBy,
        assignedByName,
        priority,
        'pending',
        instanceDueDateString,
        frequency,
        true,
        parentId,
        created_by_user || false,
        instancePeriod,
        instancePeriod
      ]
    );

    const newInstanceId = result.insertId;
    console.log(`✅ Created instance ${newInstanceId} with due date ${instanceDueDateString}, period: ${instancePeriod}`);

    // ========== FIXED: Calculate NEXT occurrence (1st day of next period) ==========
    const nextOccurrence = this.calculateNextPeriodStart(frequency, instanceDueDate);
    const nextOccurrenceString = nextOccurrence.toISOString().split('T')[0];
    
    // Calculate next period for parent task
    const nextPeriod = this.calculateNextPeriod(frequency, instancePeriod);
    
    console.log(`📅 Next parent occurrence (1st day of next period): ${nextOccurrenceString}`);
    console.log(`📅 Next parent period: ${nextPeriod}`);

    // Update parent task's next_occurrence (1st day of next period)
    await connection.execute(
      'UPDATE tasks SET next_occurrence = ?, next_period = ?, updatedAt = NOW() WHERE id = ?',
      [nextOccurrenceString, nextPeriod, parentId]
    );

    console.log(`✅ Updated parent ${parentId} - next_occurrence: ${nextOccurrenceString}, next_period: ${nextPeriod}`);

    return newInstanceId;

  } catch (error) {
    console.error(`❌ Error generating task instance for parent ${parentTask.id}:`, error);
    console.error('Stack trace:', error.stack);
    throw error;
  }
}

// ==================== NEW: Calculate 1st Day of Next Period ====================
calculateNextPeriodStart(frequency, currentDate) {
  console.log(`📅 Calculating next period start for frequency: ${frequency}`);
  console.log(`   Current date: ${currentDate.toISOString()}`);
  
  // Clone the date to avoid mutation
  const nextDate = new Date(currentDate);
  
  switch (frequency) {
    case 'minutely':
      nextDate.setUTCMinutes(nextDate.getUTCMinutes() + 1);
      // Set to 1st second of the minute
      nextDate.setUTCSeconds(0, 0);
      break;
      
    case 'hourly':
      nextDate.setUTCHours(nextDate.getUTCHours() + 1);
      // Set to 1st minute of the hour
      nextDate.setUTCMinutes(0, 0, 0);
      break;
      
    case 'daily':
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      // Set to midnight of next day
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    case 'weekly':
      nextDate.setUTCDate(nextDate.getUTCDate() + 7);
      // Set to midnight of Monday next week
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    case 'monthly':
      // Move to 1st day of next month
      nextDate.setUTCMonth(nextDate.getUTCMonth() + 1);
      nextDate.setUTCDate(1);
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    case 'quarterly':
      // Move to 1st day of next quarter
      const currentMonth = nextDate.getUTCMonth(); // 0-indexed
      let nextQuarterMonth;
      
      // Determine next quarter: Jan(0), Apr(3), Jul(6), Oct(9)
      if (currentMonth < 3) nextQuarterMonth = 3; // Apr
      else if (currentMonth < 6) nextQuarterMonth = 6; // Jul
      else if (currentMonth < 9) nextQuarterMonth = 9; // Oct
      else nextQuarterMonth = 0; // Next year Jan
      
      if (nextQuarterMonth === 0) {
        nextDate.setUTCFullYear(nextDate.getUTCFullYear() + 1);
      }
      nextDate.setUTCMonth(nextQuarterMonth);
      nextDate.setUTCDate(1);
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    case 'half_year':
      // Move to 1st day of next half-year period
      const currentHalfYearMonth = nextDate.getUTCMonth();
      let nextHalfYearMonth;
      
      // Half-year periods: Jan(0) or Jul(6)
      if (currentHalfYearMonth < 6) {
        nextHalfYearMonth = 6; // Jul
      } else {
        nextHalfYearMonth = 0; // Next year Jan
        nextDate.setUTCFullYear(nextDate.getUTCFullYear() + 1);
      }
      
      nextDate.setUTCMonth(nextHalfYearMonth);
      nextDate.setUTCDate(1);
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    case 'yearly':
      // Move to 1st day of next year
      nextDate.setUTCFullYear(nextDate.getUTCFullYear() + 1);
      nextDate.setUTCMonth(0); // January
      nextDate.setUTCDate(1);
      nextDate.setUTCHours(0, 0, 0, 0);
      break;
      
    default:
      console.log(`⚠️ Unknown frequency: ${frequency}, using current date`);
  }
  
  console.log(`📅 Next period start: ${nextDate.toISOString()}`);
  return nextDate;
}

// ==================== Updated: Calculate Next Period ====================
calculateNextPeriod(frequency, currentPeriod) {
  if (!currentPeriod) return null;

  try {
    console.log(`📅 Calculating next period: ${currentPeriod} (${frequency})`);
    
    // Handle different period formats
    let monthName, yearStr;
    
    if (currentPeriod.includes(' ')) {
      // Format: "January 2024"
      [monthName, yearStr] = currentPeriod.split(' ');
    } else if (currentPeriod.includes('-')) {
      // Format: "2024-Q1" or similar
      // For simplicity, let's assume standard format for now
      return this.calculateNextPeriodFromString(frequency, currentPeriod);
    } else {
      console.log(`❌ Unknown period format: ${currentPeriod}`);
      return null;
    }
    
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    
    let monthIndex = monthNames.indexOf(monthName);
    let year = parseInt(yearStr);
    
    if (monthIndex === -1 || isNaN(year)) {
      console.log(`❌ Could not parse period: ${currentPeriod}`);
      return null;
    }
    
    console.log(`   Month index: ${monthIndex}, Year: ${year}`);

    switch (frequency) {
      case 'monthly':
        monthIndex += 1;
        if (monthIndex >= 12) {
          monthIndex = 0;
          year += 1;
        }
        break;
        
      case 'quarterly':
        // Quarters: Jan(0), Apr(3), Jul(6), Oct(9)
        if (monthIndex === 0) monthIndex = 3;      // Jan → Apr
        else if (monthIndex === 3) monthIndex = 6;  // Apr → Jul
        else if (monthIndex === 6) monthIndex = 9;  // Jul → Oct
        else if (monthIndex === 9) {                // Oct → Next year Jan
          monthIndex = 0;
          year += 1;
        } else {
          // If not on quarter boundary, move to next quarter
          if (monthIndex < 3) monthIndex = 3;
          else if (monthIndex < 6) monthIndex = 6;
          else if (monthIndex < 9) monthIndex = 9;
          else {
            monthIndex = 0;
            year += 1;
          }
        }
        break;
        
      case 'half_year':
        // Half-years: Jan(0) or Jul(6)
        if (monthIndex < 6) {
          monthIndex = 6; // Jan → Jul
        } else {
          monthIndex = 0; // Jul → Next year Jan
          year += 1;
        }
        break;
        
      case 'yearly':
        year += 1;
        // Keep same month
        break;
        
      default:
        console.log(`   Unknown frequency for period: ${frequency}`);
        return null;
    }

    const result = `${monthNames[monthIndex]} ${year}`;
    console.log(`   Next period: ${result}`);
    return result;
    
  } catch (error) {
    console.error('❌ Error calculating next period:', error);
    return null;
  }
}

// ==================== NEW: Calculate Next Period from String ====================
calculateNextPeriodFromString(frequency, currentPeriod) {
  // Handle quarter formats like "2024-Q1", "Q1 2024", etc.
  if (currentPeriod.match(/Q\d/i)) {
    const match = currentPeriod.match(/(\d{4}).*Q(\d)/i);
    if (match) {
      const year = parseInt(match[1]);
      const quarter = parseInt(match[2]);
      
      let nextYear = year;
      let nextQuarter = quarter + 1;
      
      if (nextQuarter > 4) {
        nextQuarter = 1;
        nextYear += 1;
      }
      
      return `${nextYear}-Q${nextQuarter}`;
    }
  }
  
  // Handle half-year formats
  if (currentPeriod.match(/H\d/i)) {
    const match = currentPeriod.match(/(\d{4}).*H(\d)/i);
    if (match) {
      const year = parseInt(match[1]);
      const half = parseInt(match[2]);
      
      let nextYear = year;
      let nextHalf = half + 1;
      
      if (nextHalf > 2) {
        nextHalf = 1;
        nextYear += 1;
      }
      
      return `${nextYear}-H${nextHalf}`;
    }
  }
  
  return null;
}
  
  calculateNextPeriod(frequency, currentPeriod) {
    if (!currentPeriod) return null;

    try {
      const [monthName, yearStr] = currentPeriod.split(' ');
      const year = parseInt(yearStr);
      const monthNames = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
      ];
      let monthIndex = monthNames.indexOf(monthName);
      let nextYear = year;

      if (monthIndex === -1 || isNaN(year)) {
        console.log(`❌ Could not parse period: ${currentPeriod}`);
        return null;
      }

      console.log(`📅 Calculating next period: ${currentPeriod} (${frequency})`);
      console.log(`   Month index: ${monthIndex}, Year: ${year}`);

      switch (frequency) {
        case 'monthly':
          monthIndex += 1;
          if (monthIndex >= 12) {
            monthIndex = 0;
            nextYear += 1;
          }
          break;
        case 'quarterly':
          monthIndex += 3;
          if (monthIndex >= 12) {
            monthIndex = monthIndex - 12;
            nextYear += 1;
          }
          break;
        case 'half_year':
          monthIndex += 6;
          if (monthIndex >= 12) {
            monthIndex = monthIndex - 12;
            nextYear += 1;
          }
          break;
        case 'yearly':
          nextYear += 1;
          break;
        default:
          console.log(`   Unknown frequency for period: ${frequency}`);
          return null;
      }

      const result = `${monthNames[monthIndex]} ${nextYear}`;
      console.log(`   Next period: ${result}`);
      return result;
    } catch (error) {
      console.error('❌ Error calculating next period:', error);
      return null;
    }
  }

  // ==================== Should Generate Date Based ====================
async shouldGenerateDateBased(connection, parentTask, currentDate) {
  const { frequency, id, next_occurrence, dueDate } = parentTask;

  console.log(`\n📅 Checking if should generate for parent ${id} (${frequency})`);
  
  // Format dates to strings
  const nextOccurrenceString = this.formatDateToString(next_occurrence);
  const dueDateString = this.formatDateToString(dueDate);
  
  console.log(`   Parent next_occurrence (1st day of period): ${nextOccurrenceString}`);
  console.log(`   Parent dueDate: ${dueDateString}`);
  console.log(`   Current date: ${currentDate.toISOString()}`);

  // Use next_occurrence if it exists (1st day of current period)
  // If not, use dueDate (for first generation)
  const targetDateString = nextOccurrenceString || dueDateString;
  
  if (!targetDateString) {
    console.log(`❌ No target date found for parent ${id}`);
    return false;
  }

  const targetComponents = this.parseDateComponents(targetDateString);
  
  // Compare dates - we want to generate ON or AFTER the target date
  const currentDateUTC = new Date(Date.UTC(
    currentDate.getUTCFullYear(),
    currentDate.getUTCMonth(),
    currentDate.getUTCDate(),
    0, 0, 0, 0
  ));
  
  const targetDateUTC = new Date(Date.UTC(
    targetComponents.year,
    targetComponents.month - 1,
    targetComponents.day,
    0, 0, 0, 0
  ));

  // For period-based tasks, we generate when current date is >= target date
  const shouldGenerate = currentDateUTC >= targetDateUTC;

  console.log(`   Current UTC date: ${currentDateUTC.toISOString().split('T')[0]}`);
  console.log(`   Target UTC date: ${targetDateUTC.toISOString().split('T')[0]}`);
  console.log(`   Should generate: ${shouldGenerate ? 'YES (current >= target)' : 'NO'}`);

  return shouldGenerate;
}
  
  getConnectionPool(databaseName) {
    if (this.connectionPools.has(databaseName)) {
      return this.connectionPools.get(databaseName);
    }

    const pool = mysql.createPool({
      host: 'localhost',
      user: 'root',
      password: '123',
      database: databaseName,
      waitForConnections: true,
      connectionLimit: 5,
      queueLimit: 0
    });

    this.connectionPools.set(databaseName, pool);
    return pool;
  }

  async checkForDuplicateGeneration(connection, parentTask, currentDate) {
    try {
      const { id: parentId, frequency } = parentTask;
      const currentDateUTC = currentDate.toISOString().split('T')[0];

      console.log(`\n🔍 Checking for duplicate generation for parent ${parentId} on ${currentDateUTC}`);

      const [existingInstances] = await connection.execute(`
        SELECT id, dueDate, createdAt 
        FROM tasks 
        WHERE parent_task_id = ? 
          AND id != ?
          AND DATE(createdAt) = ?
        ORDER BY createdAt DESC 
        LIMIT 1
      `, [parentId, parentId, currentDateUTC]);

      if (existingInstances.length > 0) {
        console.log(`⏭️ Task ${parentId} already generated today: ${existingInstances[0].id}`);
        return true;
      }

      return false;
    } catch (error) {
      console.error(`Error checking duplicate generation for parent ${parentTask.id}:`, error);
      return false;
    }
  }

  async processParentTask(connection, parentTask, currentDate) {
    try {
      console.log(`\n🔄 Processing parent task ${parentTask.id}: "${parentTask.title}" (${parentTask.frequency}, status: ${parentTask.status})`);

      const hasDuplicate = await this.checkForDuplicateGeneration(connection, parentTask, currentDate);
      if (hasDuplicate) {
        console.log(`⏭️ Skipping parent task ${parentTask.id} - duplicate generation detected`);
        return { generated: false, reason: 'duplicate' };
      }

      const shouldGenerate = await this.shouldGenerateDateBased(
        connection,
        parentTask,
        currentDate
      );

      if (!shouldGenerate) {
        console.log(`⏭️ Skipping parent task ${parentTask.id} - not due at this time`);
        return { generated: false, reason: 'not_due' };
      }

      const instanceId = await this.generateTaskInstance(connection, parentTask, currentDate);

      if (instanceId) {
        const lastGenKey = `${parentTask.id}_${parentTask.frequency}`;
        this.lastGenerationTimes.set(lastGenKey, currentDate.getTime());

        console.log(`✅ Successfully generated instance ${instanceId} for parent task ${parentTask.id}`);
        return { generated: true, instanceId };
      }

      return { generated: false, reason: 'generation_failed' };

    } catch (error) {
      console.error(`❌ Error processing parent task ${parentTask.id}:`, error);
      return { generated: false, reason: 'error', error };
    }
  }

  async processCompanyTasks(databaseName, specificFrequency = null) {
    let companyConnection;
    try {
      console.log(`\n🔄 Processing recurring tasks for company: ${databaseName}`);

      const pool = this.getConnectionPool(databaseName);
      companyConnection = await pool.getConnection();

      const currentDate = new Date();
      const currentDateString = currentDate.toISOString().split('T')[0];

      console.log(`📅 Current date/time: ${currentDate.toISOString()}`);

      let frequencyFilter = '';
      let params = [];

      if (specificFrequency) {
        frequencyFilter = 'AND frequency = ?';
        params.push(specificFrequency);
      }

      const [parentTasks] = await companyConnection.execute(`
        SELECT 
          id, 
          title, 
          description, 
          party_name,
          assignedTo, 
          assignedBy, 
          assignedByName,
          priority, 
          status, 
          dueDate, 
          frequency, 
          next_occurrence,
          is_recurring,
          parent_task_id,
          created_by_user,
          generated_month,
          period
        FROM tasks 
        WHERE is_recurring = true 
          AND parent_task_id = id
          AND frequency != 'one_time'
          ${frequencyFilter}
        ORDER BY frequency, next_occurrence
      `, params);

      console.log(`📋 Found ${parentTasks.length} parent recurring tasks to process in ${databaseName}`);

      let generatedCount = 0;
      let skippedCount = 0;
      let duplicateCount = 0;

      for (const parentTask of parentTasks) {
        const result = await this.processParentTask(
          companyConnection,
          parentTask,
          currentDate
        );

        if (result.generated) {
          generatedCount++;
        } else if (result.reason === 'duplicate') {
          duplicateCount++;
        } else {
          skippedCount++;
        }
      }

      if (generatedCount > 0 || skippedCount > 0 || duplicateCount > 0) {
        console.log(`📊 ${databaseName}: Generated ${generatedCount} new instances, skipped ${skippedCount}, duplicates prevented: ${duplicateCount}`);
      }

    } catch (error) {
      console.error(`❌ Error processing tasks for ${databaseName}:`, error);
    } finally {
      if (companyConnection) {
        companyConnection.release();
      }
    }
  }

  scheduleRecurringTaskGeneration() {
  console.log('⏰ Scheduling recurring task generation...');

  this.cronJobs.forEach(job => job.stop());
  this.cronJobs = [];

  // Use staggered times to avoid database locks
  const schedules = [
    { 
      frequency: 'monthly', 
      cron: '* * * * *', // 1st of month at 01:00
      description: '1st of month at 01:00'
    },
    { 
      frequency: 'quarterly', 
      cron: '0 2 1 1,4,7,10 *', // 1st of Jan, Apr, Jul, Oct at 02:00
      description: '1st of Jan, Apr, Jul, Oct at 02:00'
    },
    { 
      frequency: 'half_year', 
      cron: '0 3 1 1,7 *', // 1st of Jan & Jul at 03:00
      description: '1st of Jan & Jul at 03:00'
    },
    { 
      frequency: 'yearly', 
      cron: '0 4 1 1 *', // 1st of Jan at 04:00
      description: '1st of Jan at 04:00'
    },
    { 
      frequency: 'daily', 
      cron: '0 5 * * *', // Daily at 05:00
      description: 'Daily at 05:00'
    },
    { 
      frequency: 'weekly', 
      cron: '0 6 * * 1', // Monday at 06:00
      description: 'Monday at 06:00'
    },
    { 
      frequency: 'hourly', 
      cron: '0 * * * *', // Every hour at minute 0
      description: 'Every hour at minute 0'
    },
    { 
      frequency: 'minutely', 
      cron: '*/30 * * * * *', // Every 30 seconds (testing)
      description: 'Every 30 seconds (testing)'
    }
  ];

  schedules.forEach(schedule => {
    try {
      const job = cron.schedule(schedule.cron, async () => {
        console.log(`\n📅 [SCHEDULED] Running ${schedule.frequency} task generation at ${new Date().toISOString()}`);
        await this.generateRecurringTasks(schedule.frequency);
      });
      
      this.cronJobs.push(job);
      console.log(`✅ Scheduled ${schedule.frequency}: ${schedule.description}`);
    } catch (error) {
      console.error(`❌ Failed to schedule ${schedule.frequency}:`, error);
    }
  });

  console.log('✅ All recurring task generations scheduled');
}

  async generateRecurringTasks(specificFrequency = null) {
    let mainConnection;
    try {
      mainConnection = await mysql.createConnection({
        host: 'localhost',
        user: 'root',
        password: '123',
        database: 'task_master'
      });

      const [companies] = await mainConnection.execute(
        'SELECT DatabaseName FROM company_details WHERE Status = "active"'
      );

      console.log(`🔍 Found ${companies.length} active companies for ${specificFrequency || 'all'} task generation`);

      for (const company of companies) {
        await this.processCompanyTasks(company.DatabaseName, specificFrequency);
      }

      console.log(`✅ Completed ${specificFrequency || 'all'} recurring task generation for all companies`);

    } catch (error) {
      console.error(`❌ Error in task scheduler for ${specificFrequency}:`, error);
    } finally {
      if (mainConnection) {
        await mainConnection.end();
      }
    }
  }

  start() {
    if (this.isRunning) {
      console.log('✅ Task scheduler is already running');
      return;
    }

    this.isRunning = true;

    console.log('🚀 Starting Task Scheduler...');

    this.scheduleRecurringTaskGeneration();

    console.log('✅ Task Scheduler started successfully');
  }

  stop() {
    if (!this.isRunning) {
      console.log('ℹ️ Task scheduler is already stopped');
      return;
    }

    this.isRunning = false;
    this.lastGenerationTimes.clear();

    this.cronJobs.forEach(job => {
      job.stop();
    });
    this.cronJobs = [];

    this.connectionPools.forEach((pool, databaseName) => {
      pool.end().then(() => {
        console.log(`✅ Closed connection pool for: ${databaseName}`);
      }).catch(error => {
        console.error(`❌ Error closing pool for ${databaseName}:`, error);
      });
    });

    this.connectionPools.clear();
    console.log('🛑 Task scheduler stopped completely');
  }
}

// Create and export singleton instance
export const taskScheduler = new TaskScheduler();
export default taskScheduler;