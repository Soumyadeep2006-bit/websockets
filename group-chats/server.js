
const WebSocket = require("ws");

const server = new WebSocket.Server({ port: 8080 });

const connectionsByUser = new Map();
const rooms = new Map();

// Create a room if needed and add the socket to it.
function joinRoom(socket, roomName) {
  if (!rooms.has(roomName)) {
    rooms.set(roomName, new Set());
  }

  rooms.get(roomName).add(socket);
}

// Send the current online-user list to every connected client.
function broadcastOnlineUsers() {
  const onlineUsers = Array.from(connectionsByUser.keys());

  const message = JSON.stringify({
    type: "onlineUsers",
    users: onlineUsers
  });

  server.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

server.on("connection", (socket, request) => {
  // Read and validate the username from the connection URL.
  const url = new URL(request.url, "http://localhost:8080");
  const username = url.searchParams.get("username");

  if (
    !username ||
    !username.trim() ||
    username.trim().length > 30
  ) {
    socket.close(1008, "Invalid username");
    return;
  }

  // Store the username on the server-side socket.
  socket.username = username.trim();
  const name = socket.username;

  if (!connectionsByUser.has(name)) {
    connectionsByUser.set(name, new Set());
  }

  connectionsByUser.get(name).add(socket);

  broadcastOnlineUsers();

  console.log("Online users:", Array.from(connectionsByUser.keys()));
  console.log(
    "Connections for " + name + ":",
    connectionsByUser.get(name).size
  );
  console.log("Connected user:", name);
  console.log("Connected clients:", server.clients.size);

  // Handle incoming messages.
  socket.on("message", (message) => {
    try {
      const chatMessage = JSON.parse(message.toString());

      // JOIN ROOM
      if (chatMessage.type === "joinRoom") {
        const roomName =
          typeof chatMessage.room === "string"
            ? chatMessage.room.trim()
            : "";

        if (!roomName || roomName.length > 50) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Invalid room name."
          }));
          return;
        }

        joinRoom(socket, roomName);

        socket.send(JSON.stringify({
          type: "roomJoined",
          room: roomName
        }));

        return;
      }

      // LEAVE ROOM
      if (chatMessage.type === "leaveRoom") {
        const roomName =
          typeof chatMessage.room === "string"
            ? chatMessage.room.trim()
            : "";

        if (!roomName || roomName.length > 50) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Invalid room name."
          }));
          return;
        }

        const roomMembers = rooms.get(roomName);

        if (!roomMembers || !roomMembers.has(socket)) {
          socket.send(JSON.stringify({
            type: "error",
            message: "You are not a member of this room."
          }));
          return;
        }

        roomMembers.delete(socket);

        if (roomMembers.size === 0) {
          rooms.delete(roomName);
        }

        socket.send(JSON.stringify({
          type: "roomLeft",
          room: roomName
        }));

        return;
      }

      // ROOM MESSAGE
      if (chatMessage.type === "roomMessage") {
        const roomName =
          typeof chatMessage.room === "string"
            ? chatMessage.room.trim()
            : "";

        if (!roomName || roomName.length > 50) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Invalid room name."
          }));
          return;
        }

        // Validate text before calling trim().
        if (
          typeof chatMessage.text !== "string" ||
          !chatMessage.text.trim() ||
          chatMessage.text.trim().length > 2000
        ) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Message must contain 1–2000 characters."
          }));
          return;
        }

        const roomMembers = rooms.get(roomName);

        // The server, not the client, determines membership.
        if (!roomMembers || !roomMembers.has(socket)) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Join this room before sending messages."
          }));
          return;
        }

        const outgoingMessage = JSON.stringify({
          type: "roomMessage",
          room: roomName,
          from: socket.username,
          text: chatMessage.text.trim()
        });

        // Deliver only to members of this room.
        roomMembers.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(outgoingMessage);
          }
        });

        return;
      }

      // Validate text for private and public chat messages.
      if (
        typeof chatMessage.text !== "string" ||
        !chatMessage.text.trim() ||
        chatMessage.text.trim().length > 2000
      ) {
        socket.send(JSON.stringify({
          type: "error",
          message: "Message must contain 1–2000 characters."
        }));
        return;
      }

      // PRIVATE MESSAGE
      if (chatMessage.type === "private") {
        const recipientName =
          typeof chatMessage.to === "string"
            ? chatMessage.to.trim()
            : "";

        if (!recipientName) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Please provide a recipient username."
          }));
          return;
        }

        const recipientConnections =
          connectionsByUser.get(recipientName);

        if (!recipientConnections) {
          socket.send(JSON.stringify({
            type: "error",
            message: "Recipient is not online."
          }));
          return;
        }

        const outgoingMessage = JSON.stringify({
          type: "privateMessage",
          from: socket.username,
          to: recipientName,
          text: chatMessage.text.trim()
        });

        // Send to every connected tab belonging to the recipient.
        recipientConnections.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(outgoingMessage);
          }
        });

        // Also show the message to the sending socket.
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(outgoingMessage);
        }

        return;
      }

      // PUBLIC MESSAGE: broadcast to every connected client.
      const outgoingMessage = JSON.stringify({
        username: socket.username,
        text: chatMessage.text.trim()
      });

      server.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(outgoingMessage);
        }
      });
    } catch (error) {
      console.log("Invalid message received:", error.message);
    }
  });

  // Clean up room and user membership when this socket closes.
  socket.on("close", () => {
    const name = socket.username;

    // Remove this socket from every room.
    rooms.forEach((roomMembers, roomName) => {
      roomMembers.delete(socket);

      // Delete rooms that no longer have any members.
      if (roomMembers.size === 0) {
        rooms.delete(roomName);
      }
    });

    // Remove this socket from the user's connections.
    const userConnections = connectionsByUser.get(name);

    if (userConnections) {
      userConnections.delete(socket);

      if (userConnections.size === 0) {
        connectionsByUser.delete(name);
      }
    }

    broadcastOnlineUsers();

    console.log("Online users:", Array.from(connectionsByUser.keys()));
    console.log("Disconnected user:", name);
    console.log(
      "Remaining connections for this user:",
      userConnections?.size ?? 0
    );
    console.log("Connected clients:", server.clients.size);
  });

  socket.on("error", (error) => {
    console.log("Socket error:", error.message);
  });
});

console.log("WebSocket server running on port 8080");
