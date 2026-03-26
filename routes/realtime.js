// routes/realtime.js
import express from 'express';

const router = express.Router();

// Store active connections
const activeConnections = new Map();

// Real-time updates endpoint
router.get('/updates', (req, res) => {
  const userId = req.query.userId;
  const company = req.query.company;
  
  if (!userId || !company) {
    return res.status(400).json({ error: 'Missing userId or company' });
  }

  console.log(`🔗 Real-time connection established for user: ${userId} in company: ${company}`);
  
  // Set headers for Server-Sent Events
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Cache-Control'
  });

  // Send initial connection message
  res.write(`data: ${JSON.stringify({ type: 'CONNECTED', message: 'Real-time updates connected' })}\n\n`);

  // Store the response object for this user
  const connectionId = `${company}_${userId}`;
  if (!activeConnections.has(connectionId)) {
    activeConnections.set(connectionId, new Set());
  }
  activeConnections.get(connectionId).add(res);

  // Send periodic pings to keep connection alive
  const pingInterval = setInterval(() => {
    if (res.writableEnded) {
      clearInterval(pingInterval);
      return;
    }
    res.write(`data: ${JSON.stringify({ type: 'PING', timestamp: Date.now() })}\n\n`);
  }, 30000);

  // Remove connection when client disconnects
  req.on('close', () => {
    clearInterval(pingInterval);
    if (activeConnections.has(connectionId)) {
      activeConnections.get(connectionId).delete(res);
      if (activeConnections.get(connectionId).size === 0) {
        activeConnections.delete(connectionId);
      }
    }
    console.log(`🔗 Real-time connection closed for user: ${userId}`);
  });
});

// Function to send updates to specific user
export const sendUserUpdate = (companyDatabase, userId, updateData) => {
  const connectionId = `${companyDatabase}_${userId}`;
  if (activeConnections.has(connectionId)) {
    const message = `data: ${JSON.stringify(updateData)}\n\n`;
    activeConnections.get(connectionId).forEach(res => {
      try {
        if (!res.writableEnded) {
          res.write(message);
          console.log(`📤 Sent real-time update to user ${userId}:`, updateData.type);
        }
      } catch (error) {
        console.error('Error sending real-time update:', error);
      }
    });
  } else {
    console.log(`ℹ️  No active connections for user ${userId} in company ${companyDatabase}`);
  }
};

// Function to broadcast to all users in company
export const broadcastCompanyUpdate = (companyDatabase, updateData) => {
  const prefix = `${companyDatabase}_`;
  let sentCount = 0;
  
  activeConnections.forEach((connections, connectionId) => {
    if (connectionId.startsWith(prefix)) {
      const message = `data: ${JSON.stringify(updateData)}\n\n`;
      connections.forEach(res => {
        try {
          if (!res.writableEnded) {
            res.write(message);
            sentCount++;
          }
        } catch (error) {
          console.error('Error broadcasting update:', error);
        }
      });
    }
  });
  
  console.log(`📤 Broadcasted update to ${sentCount} connections in company ${companyDatabase}`);
};

// Cleanup function to remove stale connections
export const cleanupConnections = () => {
  activeConnections.forEach((connections, connectionId) => {
    const activeConnections = Array.from(connections).filter(res => !res.writableEnded);
    if (activeConnections.length === 0) {
      activeConnections.delete(connectionId);
    } else {
      activeConnections.set(connectionId, new Set(activeConnections));
    }
  });
};

// Run cleanup every 5 minutes
setInterval(cleanupConnections, 300000);

export default router;