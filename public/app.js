// ===== HobbyChat Client Application =====

class HobbyChat {
    constructor() {
        this.socket = null;
        this.username = null;
        this.currentChat = null;
        this.pendingRequestTo = null;
        this.pendingRequestFrom = null;

        this.initElements();
        this.bindEvents();
    }

    initElements() {
        // Screens
        this.loginScreen = document.getElementById('login-screen');
        this.mainScreen = document.getElementById('main-screen');

        // Login elements
        this.loginForm = document.getElementById('login-form');
        this.usernameInput = document.getElementById('username-input');
        this.joinBtn = document.getElementById('join-btn');
        this.loginError = document.getElementById('login-error');
        this.userCount = document.getElementById('user-count');

        // Sidebar elements
        this.currentUserInitial = document.getElementById('current-user-initial');
        this.currentUsername = document.getElementById('current-username');
        this.logoutBtn = document.getElementById('logout-btn');
        this.usersList = document.getElementById('users-list');
        this.noUsers = document.getElementById('no-users');

        // Chat elements
        this.chatWelcome = document.getElementById('chat-welcome');
        this.chatActive = document.getElementById('chat-active');
        this.chatPending = document.getElementById('chat-pending');
        this.partnerInitial = document.getElementById('partner-initial');
        this.partnerName = document.getElementById('partner-name');
        this.endChatBtn = document.getElementById('end-chat-btn');
        this.messagesContainer = document.getElementById('messages-container');
        this.messageForm = document.getElementById('message-form');
        this.messageInput = document.getElementById('message-input');
        this.pendingUsername = document.getElementById('pending-username');

        // Modal elements
        this.requestModal = document.getElementById('request-modal');
        this.requesterName = document.getElementById('requester-name');
        this.acceptRequestBtn = document.getElementById('accept-request-btn');
        this.rejectRequestBtn = document.getElementById('reject-request-btn');

        // Toast
        this.toast = document.getElementById('toast');
    }

    bindEvents() {
        // Login form
        this.loginForm.addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleLogin();
        });

        // Logout button
        this.logoutBtn.addEventListener('click', () => this.handleLogout());

        // Message form
        this.messageForm.addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleSendMessage();
        });

        // End chat button
        this.endChatBtn.addEventListener('click', () => this.handleEndChat());

        // Request modal buttons
        this.acceptRequestBtn.addEventListener('click', () => this.handleAcceptRequest());
        this.rejectRequestBtn.addEventListener('click', () => this.handleRejectRequest());
    }

    // ===== WebSocket Connection =====
    connect() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}`;

        this.socket = new WebSocket(wsUrl);

        this.socket.onopen = () => {
            console.log('WebSocket connected');
            this.send('JOIN', { username: this.username });
        };

        this.socket.onmessage = (event) => {
            const { type, data } = JSON.parse(event.data);
            this.handleServerMessage(type, data);
        };

        this.socket.onclose = () => {
            console.log('WebSocket disconnected');
            if (this.username) {
                this.showToast('Connection lost. Please refresh.', 'error');
                this.resetToLogin();
            }
        };

        this.socket.onerror = (error) => {
            console.error('WebSocket error:', error);
            this.showError('Connection failed. Please try again.');
        };
    }

    send(type, data) {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({ type, data }));
        }
    }

    // ===== Server Message Handler =====
    handleServerMessage(type, data) {
        switch (type) {
            case 'JOIN_SUCCESS':
                this.onJoinSuccess(data);
                break;
            case 'USER_LIST_UPDATE':
                this.onUserListUpdate(data);
                break;
            case 'REQUEST_RECEIVED':
                this.onRequestReceived(data);
                break;
            case 'REQUEST_ACCEPTED':
                this.onRequestAccepted(data);
                break;
            case 'REQUEST_REJECTED':
                this.onRequestRejected(data);
                break;
            case 'CHAT_STARTED':
                this.onChatStarted(data);
                break;
            case 'NEW_MESSAGE':
                this.onNewMessage(data);
                break;
            case 'MESSAGE_SENT':
                this.onMessageSent(data);
                break;
            case 'CHAT_ENDED':
                this.onChatEnded(data);
                break;
            case 'USER_DISCONNECTED':
                this.onUserDisconnected(data);
                break;
            case 'ERROR':
                this.onError(data);
                break;
        }
    }

    // ===== Event Handlers =====
    onJoinSuccess(data) {
        this.username = data.username;
        this.currentUserInitial.textContent = this.username[0].toUpperCase();
        this.currentUsername.textContent = this.username;

        this.loginScreen.classList.remove('active');
        this.mainScreen.classList.add('active');

        this.showToast(`Welcome, ${this.username}! 🎉`, 'success');
    }

    onUserListUpdate(data) {
        const users = data.users || [];
        this.userCount.textContent = users.length + 1; // +1 for self

        if (users.length === 0) {
            this.usersList.innerHTML = '';
            this.noUsers.classList.remove('hidden');
        } else {
            this.noUsers.classList.add('hidden');
            this.renderUsersList(users);
        }
    }

    renderUsersList(users) {
        this.usersList.innerHTML = users.map(user => {
            const statusClass = user.status || 'available';
            const statusText = this.getStatusText(user.status);
            const isChatting = user.status === 'chatting';

            return `
                <li class="user-item ${isChatting ? 'chatting' : ''}" 
                    data-username="${user.username}"
                    ${isChatting ? '' : `onclick="app.handleUserClick('${user.username}', '${user.status}')"`}>
                    <div class="user-item-info">
                        <div class="user-item-avatar">${user.username[0].toUpperCase()}</div>
                        <span class="user-item-name">${user.username}</span>
                    </div>
                    <span class="user-item-status ${statusClass}">${statusText}</span>
                </li>
            `;
        }).join('');
    }

    getStatusText(status) {
        const statusMap = {
            'available': 'Available',
            'request_sent': 'Request Sent',
            'request_received': 'Accept?',
            'chatting': 'In Chat',
            'requested': 'Pending'
        };
        return statusMap[status] || 'Available';
    }

    onRequestReceived(data) {
        this.pendingRequestFrom = data.from;
        this.requesterName.textContent = data.from;
        this.requestModal.classList.remove('hidden');
        this.playNotificationSound();
    }

    onRequestAccepted(data) {
        this.startChat(data.with);
        this.showToast(`${data.with} accepted your request! 🎉`, 'success');
    }

    onRequestRejected(data) {
        this.pendingRequestTo = null;
        this.showChatWelcome();
        this.showToast(`${data.by} declined your request`, 'error');
    }

    onChatStarted(data) {
        this.startChat(data.with);
    }

    startChat(partner) {
        this.currentChat = partner;
        this.pendingRequestTo = null;
        this.pendingRequestFrom = null;

        this.partnerInitial.textContent = partner[0].toUpperCase();
        this.partnerName.textContent = partner;
        this.messagesContainer.innerHTML = '';

        this.chatWelcome.classList.add('hidden');
        this.chatPending.classList.add('hidden');
        this.chatActive.classList.remove('hidden');

        this.messageInput.focus();
    }

    onNewMessage(data) {
        this.addMessage(data.message, data.from, data.timestamp, false);
    }

    onMessageSent(data) {
        this.addMessage(data.message, data.from, data.timestamp, true);
    }

    addMessage(text, from, timestamp, isSent) {
        const messageEl = document.createElement('div');
        messageEl.className = `message ${isSent ? 'sent' : 'received'}`;

        const time = new Date(timestamp).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit'
        });

        messageEl.innerHTML = `
            <div class="message-text">${this.escapeHtml(text)}</div>
            <div class="message-time">${time}</div>
        `;

        this.messagesContainer.appendChild(messageEl);
        this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
    }

    onChatEnded(data) {
        this.currentChat = null;
        this.showChatWelcome();
        this.showToast('Chat ended', 'info');
    }

    onUserDisconnected(data) {
        this.currentChat = null;
        this.showChatWelcome();
        this.showToast(`${data.username} disconnected`, 'error');
    }

    onError(data) {
        if (!this.username) {
            this.showError(data.message);
        } else {
            this.showToast(data.message, 'error');
        }
    }

    // ===== User Actions =====
    handleLogin() {
        const username = this.usernameInput.value.trim();

        if (!username) {
            this.showError('Please enter a username');
            return;
        }

        if (!/^[a-zA-Z0-9_]+$/.test(username)) {
            this.showError('Username can only contain letters, numbers, and underscores');
            return;
        }

        if (username.length > 20) {
            this.showError('Username must be 20 characters or less');
            return;
        }

        this.hideError();
        this.username = username;
        this.connect();
    }

    handleLogout() {
        if (this.socket) {
            this.socket.close();
        }
        this.resetToLogin();
    }

    handleUserClick(username, status) {
        if (this.currentChat) return;

        if (status === 'request_received') {
            this.pendingRequestFrom = username;
            this.requesterName.textContent = username;
            this.requestModal.classList.remove('hidden');
        } else if (status === 'available') {
            this.sendChatRequest(username);
        }
    }

    sendChatRequest(username) {
        this.pendingRequestTo = username;
        this.pendingUsername.textContent = username;

        this.chatWelcome.classList.add('hidden');
        this.chatPending.classList.remove('hidden');

        this.send('SEND_REQUEST', { to: username });
    }

    handleAcceptRequest() {
        this.requestModal.classList.add('hidden');
        this.send('ACCEPT_REQUEST', { from: this.pendingRequestFrom });
    }

    handleRejectRequest() {
        this.requestModal.classList.add('hidden');
        this.send('REJECT_REQUEST', { from: this.pendingRequestFrom });
        this.pendingRequestFrom = null;
    }

    handleSendMessage() {
        const message = this.messageInput.value.trim();

        if (!message || !this.currentChat) return;

        this.send('SEND_MESSAGE', { message });
        this.messageInput.value = '';
        this.messageInput.focus();
    }

    handleEndChat() {
        this.send('END_CHAT', {});
    }

    // ===== UI Helpers =====
    showChatWelcome() {
        this.chatActive.classList.add('hidden');
        this.chatPending.classList.add('hidden');
        this.chatWelcome.classList.remove('hidden');
    }

    showError(message) {
        this.loginError.textContent = message;
        this.loginError.classList.remove('hidden');
    }

    hideError() {
        this.loginError.classList.add('hidden');
    }

    showToast(message, type = 'info') {
        this.toast.textContent = message;
        this.toast.className = `toast ${type}`;
        this.toast.classList.remove('hidden');

        setTimeout(() => {
            this.toast.classList.add('hidden');
        }, 3000);
    }

    resetToLogin() {
        this.username = null;
        this.currentChat = null;
        this.pendingRequestTo = null;
        this.pendingRequestFrom = null;
        this.usernameInput.value = '';

        this.mainScreen.classList.remove('active');
        this.loginScreen.classList.add('active');
        this.showChatWelcome();
        this.hideError();
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    playNotificationSound() {
        // Simple beep using Web Audio API
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.value = 800;
            gain.gain.value = 0.1;
            osc.start();
            osc.stop(ctx.currentTime + 0.15);
        } catch (e) { }
    }
}

// Initialize app
const app = new HobbyChat();
