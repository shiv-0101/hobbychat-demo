const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

// Configuration
const PORT = 3000;
const MAX_USERS = 5;

// In-memory data store
const users = new Map(); // socketId -> user object
const pendingRequests = new Map(); // requestId -> request object

// Create HTTP server for serving static files
const server = http.createServer((req, res) => {
    let filePath = path.join(__dirname, 'public', req.url === '/' ? 'index.html' : req.url);
    const extname = path.extname(filePath);

    const mimeTypes = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'application/javascript',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon'
    };

    const contentType = mimeTypes[extname] || 'text/plain';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            if (err.code === 'ENOENT') {
                res.writeHead(404);
                res.end('File not found');
            } else {
                res.writeHead(500);
                res.end('Server error');
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content);
        }
    });
});

// Create WebSocket server
const wss = new WebSocket.Server({ server });

// Helper: Generate unique socket ID
function generateSocketId() {
    return 'socket_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Helper: Sanitize input to prevent XSS
// Only escape HTML tags - client uses textContent for safe display
function sanitize(str) {
    if (typeof str !== 'string') return '';
    return str
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// Helper: Send message to specific socket
function sendToSocket(ws, type, data) {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type, data }));
    }
}

// Helper: Get user list for broadcasting
function getUserList() {
    const userList = [];
    users.forEach((user) => {
        userList.push({
            username: user.username,
            status: user.status,
            chattingWith: user.chattingWith
        });
    });
    return userList;
}

// Helper: Broadcast user list to all connected users
function broadcastUserList() {
    const userList = getUserList();
    users.forEach((user) => {
        // Create personalized list with pending request info
        const personalizedList = userList.map(u => {
            const listItem = { ...u };

            // Check if there's a pending request between these users
            pendingRequests.forEach((req) => {
                if (req.from === user.username && req.to === u.username) {
                    listItem.status = 'request_sent';
                } else if (req.to === user.username && req.from === u.username) {
                    listItem.status = 'request_received';
                }
            });

            return listItem;
        }).filter(u => u.username !== user.username); // Exclude self

        sendToSocket(user.ws, 'USER_LIST_UPDATE', { users: personalizedList });
    });
}

// Helper: Find user by username
function findUserByUsername(username) {
    let foundUser = null;
    users.forEach((user) => {
        if (user.username === username) {
            foundUser = user;
        }
    });
    return foundUser;
}

// Helper: Remove pending requests involving a user
function removePendingRequestsForUser(username) {
    pendingRequests.forEach((req, key) => {
        if (req.from === username || req.to === username) {
            pendingRequests.delete(key);
        }
    });
}

// Handle new WebSocket connection
wss.on('connection', (ws) => {
    const socketId = generateSocketId();
    ws.socketId = socketId;

    console.log(`New connection: ${socketId}`);

    ws.on('message', (message) => {
        try {
            const { type, data } = JSON.parse(message);

            switch (type) {
                case 'JOIN':
                    handleJoin(ws, socketId, data);
                    break;
                case 'SEND_REQUEST':
                    handleSendRequest(ws, socketId, data);
                    break;
                case 'ACCEPT_REQUEST':
                    handleAcceptRequest(ws, socketId, data);
                    break;
                case 'REJECT_REQUEST':
                    handleRejectRequest(ws, socketId, data);
                    break;
                case 'SEND_MESSAGE':
                    handleSendMessage(ws, socketId, data);
                    break;
                case 'END_CHAT':
                    handleEndChat(ws, socketId);
                    break;
                default:
                    sendToSocket(ws, 'ERROR', { message: 'Unknown message type' });
            }
        } catch (error) {
            console.error('Error parsing message:', error);
            sendToSocket(ws, 'ERROR', { message: 'Invalid message format' });
        }
    });

    ws.on('close', () => {
        handleDisconnect(socketId);
    });

    ws.on('error', (error) => {
        console.error(`WebSocket error for ${socketId}:`, error);
        handleDisconnect(socketId);
    });
});

// Handle JOIN event
function handleJoin(ws, socketId, data) {
    const username = sanitize(data.username?.trim());

    // Validation
    if (!username) {
        sendToSocket(ws, 'ERROR', { message: 'Username is required' });
        return;
    }

    if (username.length > 20) {
        sendToSocket(ws, 'ERROR', { message: 'Username must be 20 characters or less' });
        return;
    }

    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
        sendToSocket(ws, 'ERROR', { message: 'Username can only contain letters, numbers, and underscores' });
        return;
    }

    // Check user limit
    if (users.size >= MAX_USERS) {
        sendToSocket(ws, 'ERROR', { message: 'User limit reached. Please try later.' });
        ws.close();
        return;
    }

    // Check username uniqueness
    if (findUserByUsername(username)) {
        sendToSocket(ws, 'ERROR', { message: 'Username already taken' });
        return;
    }

    // Add user
    const user = {
        username,
        socketId,
        status: 'available',
        chattingWith: null,
        ws
    };

    users.set(socketId, user);

    console.log(`User joined: ${username} (${socketId})`);
    console.log(`Total users: ${users.size}`);

    sendToSocket(ws, 'JOIN_SUCCESS', { username });
    broadcastUserList();
}

// Handle SEND_REQUEST event
function handleSendRequest(ws, socketId, data) {
    const sender = users.get(socketId);
    if (!sender) {
        sendToSocket(ws, 'ERROR', { message: 'You are not logged in' });
        return;
    }

    if (sender.status === 'chatting') {
        sendToSocket(ws, 'ERROR', { message: 'Cannot send request while chatting' });
        return;
    }

    const targetUsername = sanitize(data.to);
    const targetUser = findUserByUsername(targetUsername);

    if (!targetUser) {
        sendToSocket(ws, 'ERROR', { message: 'User not found' });
        return;
    }

    if (targetUser.status === 'chatting') {
        sendToSocket(ws, 'ERROR', { message: 'User is currently chatting' });
        return;
    }

    // Check if request already exists
    let requestExists = false;
    pendingRequests.forEach((req) => {
        if (req.from === sender.username && req.to === targetUsername) {
            requestExists = true;
        }
    });

    if (requestExists) {
        sendToSocket(ws, 'ERROR', { message: 'Request already sent' });
        return;
    }

    // Create request
    const requestId = `req_${Date.now()}`;
    pendingRequests.set(requestId, {
        from: sender.username,
        to: targetUsername,
        status: 'pending'
    });

    sender.status = 'requested';

    console.log(`Chat request: ${sender.username} -> ${targetUsername}`);

    sendToSocket(targetUser.ws, 'REQUEST_RECEIVED', { from: sender.username });
    broadcastUserList();
}

// Handle ACCEPT_REQUEST event
function handleAcceptRequest(ws, socketId, data) {
    const accepter = users.get(socketId);
    if (!accepter) {
        sendToSocket(ws, 'ERROR', { message: 'You are not logged in' });
        return;
    }

    const fromUsername = sanitize(data.from);
    const requester = findUserByUsername(fromUsername);

    if (!requester) {
        sendToSocket(ws, 'ERROR', { message: 'User not found' });
        return;
    }

    // Find and remove the pending request
    let foundRequest = null;
    pendingRequests.forEach((req, key) => {
        if (req.from === fromUsername && req.to === accepter.username) {
            foundRequest = { key, ...req };
        }
    });

    if (!foundRequest) {
        sendToSocket(ws, 'ERROR', { message: 'Request not found' });
        return;
    }

    pendingRequests.delete(foundRequest.key);

    // Remove all other pending requests for both users
    removePendingRequestsForUser(accepter.username);
    removePendingRequestsForUser(requester.username);

    // Start chat
    accepter.status = 'chatting';
    accepter.chattingWith = requester.username;
    requester.status = 'chatting';
    requester.chattingWith = accepter.username;

    console.log(`Chat started: ${accepter.username} <-> ${requester.username}`);

    sendToSocket(requester.ws, 'REQUEST_ACCEPTED', { with: accepter.username });
    sendToSocket(accepter.ws, 'CHAT_STARTED', { with: requester.username });
    broadcastUserList();
}

// Handle REJECT_REQUEST event
function handleRejectRequest(ws, socketId, data) {
    const rejecter = users.get(socketId);
    if (!rejecter) {
        sendToSocket(ws, 'ERROR', { message: 'You are not logged in' });
        return;
    }

    const fromUsername = sanitize(data.from);
    const requester = findUserByUsername(fromUsername);

    // Find and remove the pending request
    let foundRequest = null;
    pendingRequests.forEach((req, key) => {
        if (req.from === fromUsername && req.to === rejecter.username) {
            foundRequest = { key, ...req };
        }
    });

    if (foundRequest) {
        pendingRequests.delete(foundRequest.key);

        if (requester) {
            requester.status = 'available';
            sendToSocket(requester.ws, 'REQUEST_REJECTED', { by: rejecter.username });
        }
    }

    console.log(`Request rejected: ${fromUsername} -> ${rejecter.username}`);
    broadcastUserList();
}

// Handle SEND_MESSAGE event
function handleSendMessage(ws, socketId, data) {
    const sender = users.get(socketId);
    if (!sender) {
        sendToSocket(ws, 'ERROR', { message: 'You are not logged in' });
        return;
    }

    if (sender.status !== 'chatting' || !sender.chattingWith) {
        sendToSocket(ws, 'ERROR', { message: 'You are not in a chat' });
        return;
    }

    const messageText = sanitize(data.message?.trim());
    if (!messageText) {
        sendToSocket(ws, 'ERROR', { message: 'Message cannot be empty' });
        return;
    }

    if (messageText.length > 500) {
        sendToSocket(ws, 'ERROR', { message: 'Message too long (max 500 characters)' });
        return;
    }

    const recipient = findUserByUsername(sender.chattingWith);
    if (!recipient) {
        sendToSocket(ws, 'ERROR', { message: 'Chat partner disconnected' });
        handleEndChat(ws, socketId);
        return;
    }

    const messageData = {
        from: sender.username,
        message: messageText,
        timestamp: new Date().toISOString()
    };

    sendToSocket(recipient.ws, 'NEW_MESSAGE', messageData);
    sendToSocket(ws, 'MESSAGE_SENT', messageData);
}

// Handle END_CHAT event
function handleEndChat(ws, socketId) {
    const user = users.get(socketId);
    if (!user) return;

    if (user.status === 'chatting' && user.chattingWith) {
        const partner = findUserByUsername(user.chattingWith);

        user.status = 'available';
        user.chattingWith = null;

        if (partner) {
            partner.status = 'available';
            partner.chattingWith = null;
            sendToSocket(partner.ws, 'CHAT_ENDED', { by: user.username });
        }

        sendToSocket(ws, 'CHAT_ENDED', { by: user.username });
        console.log(`Chat ended by: ${user.username}`);
    }

    broadcastUserList();
}

// Handle disconnect
function handleDisconnect(socketId) {
    const user = users.get(socketId);
    if (!user) return;

    console.log(`User disconnected: ${user.username} (${socketId})`);

    // End chat if user was chatting
    if (user.status === 'chatting' && user.chattingWith) {
        const partner = findUserByUsername(user.chattingWith);
        if (partner) {
            partner.status = 'available';
            partner.chattingWith = null;
            sendToSocket(partner.ws, 'USER_DISCONNECTED', { username: user.username });
        }
    }

    // Remove pending requests
    removePendingRequestsForUser(user.username);

    // Remove user
    users.delete(socketId);

    console.log(`Total users: ${users.size}`);

    broadcastUserList();
}

// Start server
server.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════╗
║                                        ║
║     🎉 HobbyChat Server Running! 🎉     ║
║                                        ║
║     Open: http://localhost:${PORT}       ║
║     Max Users: ${MAX_USERS}                     ║
║                                        ║
╚════════════════════════════════════════╝
    `);
});
