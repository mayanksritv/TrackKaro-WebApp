// --- APPLICATION STATE ---
const state = {
    currentUser: null,
    loginRole: 'driver',
    watchId: null,
    publicMap: null,
    authorityMap: null,
    busMarkers: {},
    routeControls: {}, // To store and manage route lines on the map
    authorityBusListener: null, // To unsubscribe from Firestore listener on logout
};

// --- UI ELEMENTS ---
const publicView = document.getElementById('public-view');
const driverView = document.getElementById('driver-view');
const authorityView = document.getElementById('authority-view');
const authLinks = document.getElementById('auth-links');
const userInfo = document.getElementById('user-info');
const welcomeMessage = document.getElementById('welcome-message');
const loginModal = document.getElementById('login-modal');
const registerModal = document.getElementById('register-modal');

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
    const savedUser = localStorage.getItem('currentUser');
    if (savedUser) {
        state.currentUser = JSON.parse(savedUser);
        updateUIForUser();
    } else {
        showPublicView();
    }
    loginModal.addEventListener('click', (e) => {
        if (e.target === loginModal) hideModal(loginModal);
    });
    registerModal.addEventListener('click', (e) => {
        if (e.target === registerModal) hideModal(registerModal);
    });
});

// --- UI CONTROL FUNCTIONS ---
function updateUIForUser() {
    if (state.currentUser) {
        authLinks.classList.add('hidden');
        userInfo.classList.remove('hidden');
        userInfo.classList.add('flex');
        welcomeMessage.textContent = `Welcome, ${state.currentUser.username}!`;
        if (state.currentUser.role === 'driver') {
            showDriverView();
        } else if (state.currentUser.role === 'authority') {
            showAuthorityView();
        }
    } else {
        showPublicView();
    }
}

function showPublicView() {
    publicView.classList.remove('hidden');
    driverView.classList.add('hidden');
    authorityView.classList.add('hidden');
    authLinks.classList.remove('hidden');
    userInfo.classList.add('hidden');
}

function showDriverView() {
    publicView.classList.add('hidden');
    driverView.classList.remove('hidden');
    authorityView.classList.add('hidden');
}

function showAuthorityView() {
    publicView.classList.add('hidden');
    driverView.classList.add('hidden');
    authorityView.classList.remove('hidden');
    initializeAuthorityMap();
    updateDriverList();
    listenForActiveBuses();
}

// --- MAP FUNCTIONS ---
function initializePublicMap() {
    if (state.publicMap) return;
    state.publicMap = L.map('map').setView([28.4744, 77.5040], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(state.publicMap);
}

function initializeAuthorityMap() {
    if (state.authorityMap) return;
    state.authorityMap = L.map('authority-map').setView([20.5937, 78.9629], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png').addTo(state.authorityMap);
}

function updateMapMarker(map, busId, lat, lon, popupText) {
    const busIcon = L.divIcon({
        className: 'bus-icon',
        iconSize: [36, 36],
        iconAnchor: [18, 36],
        popupAnchor: [0, -36]
    });
    if (state.busMarkers[busId] && map.hasLayer(state.busMarkers[busId])) {
        state.busMarkers[busId].setLatLng([lat, lon]).getPopup().setContent(popupText);
    } else {
        state.busMarkers[busId] = L.marker([lat, lon], { icon: busIcon })
            .addTo(map)
            .bindPopup(popupText);
    }
}

function removeMapMarker(map, busId) {
    if (state.busMarkers[busId] && map.hasLayer(state.busMarkers[busId])) {
        map.removeLayer(state.busMarkers[busId]);
        delete state.busMarkers[busId];
    }
}

// --- PUBLIC USER FLOW ---
async function findBuses(event) {
    event.preventDefault();
    const source = document.getElementById('source').value.trim().toLowerCase();
    const destination = document.getElementById('destination').value.trim().toLowerCase();
    const searchError = document.getElementById('search-error');
    searchError.classList.add('hidden');

    if (!source || !destination) {
        searchError.textContent = 'Please enter both source and destination.';
        searchError.classList.remove('hidden');
        return;
    }

    document.getElementById('results-section').classList.remove('hidden');
    const busList = document.getElementById('bus-list');
    const loader = document.getElementById('results-loader');
    busList.innerHTML = '';
    loader.classList.remove('hidden');
    initializePublicMap();

    Object.values(state.routeControls).forEach(control => state.publicMap.removeControl(control));
    state.routeControls = {};

    try {
        const q = window.query(
            window.collection(window.db, "active_buses"),
            where("source_lowercase", "==", source),
            where("destination_lowercase", "==", destination)
        );
        const querySnapshot = await window.getDocs(q);
        loader.classList.add('hidden');

        if (querySnapshot.empty) {
            busList.innerHTML = `<p class="text-slate-500 text-center">No active buses found for this route.</p>`;
            return;
        }

        querySnapshot.forEach(doc => {
            const bus = doc.data();
            const busCard = document.createElement('div');
            busCard.className = "border border-slate-200 rounded-lg p-4 flex justify-between items-center";
            busCard.innerHTML = `
                <div>
                    <p class="font-bold text-slate-800">Bus: ${bus.busId}</p>
                    <p class="text-sm text-slate-600">From ${bus.source} to ${bus.destination}</p>
                </div>
                <div class="text-right">
                    <p class="font-semibold text-amber-600">ETA</p>
                    <p id="eta-${bus.busId.replace(/\s+/g, '-')}" class="text-lg font-bold text-slate-800">Calculating...</p>
                </div>
            `;
            busList.appendChild(busCard);
            calculateAndShowRoute(bus);
        });
    } catch (e) {
        console.error("Error finding buses:", e);
        loader.classList.add('hidden');
        busList.innerHTML = `<p class="text-red-500 text-center">Could not perform search. Please try again.</p>`;
    }
}

function calculateAndShowRoute(bus) {
    const etaElement = document.getElementById(`eta-${bus.busId.replace(/\s+/g, '-')}`);
    const control = L.Routing.control({
        waypoints: [
            L.latLng(bus.location.lat, bus.location.lon),
            L.latLng(bus.destinationCoords.lat, bus.destinationCoords.lon)
        ],
        routeWhileDragging: false,
        addWaypoints: false,
        createMarker: () => null,
        lineOptions: { styles: [{ color: '#059b67', opacity: 0.8, weight: 6 }] }
    }).on('routesfound', function(e) {
        const routes = e.routes;
        const summary = routes[0].summary;
        const etaMinutes = Math.round(summary.totalTime / 60);
        etaElement.textContent = `~${etaMinutes} mins`;
        const popupText = `<b>Bus: ${bus.busId}</b><br>ETA to ${bus.destination}: ~${etaMinutes} mins`;
        updateMapMarker(state.publicMap, bus.busId, bus.location.lat, bus.location.lon, popupText);
    }).on('routingerror', function(e) {
        etaElement.textContent = 'Unavailable';
        console.error('Routing error:', e);
    }).addTo(state.publicMap);
    state.routeControls[bus.busId] = control;
}

// --- AUTHENTICATION FLOW ---
function showModal(modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
function hideModal(modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
const showLoginModal = () => { showModal(loginModal); selectLoginRole('driver'); };
const hideLoginModal = () => hideModal(loginModal);
const showRegisterModal = () => showModal(registerModal);
const hideRegisterModal = () => hideModal(registerModal);

function selectLoginRole(role) {
    state.loginRole = role;
    const driverBtn = document.getElementById('login-driver-btn');
    const authorityBtn = document.getElementById('login-authority-btn');
    if (role === 'driver') {
        driverBtn.classList.add('bg-white', 'text-primary-700', 'shadow-sm');
        authorityBtn.classList.remove('bg-white', 'text-primary-700', 'shadow-sm');
    } else {
        authorityBtn.classList.add('bg-white', 'text-primary-700', 'shadow-sm');
        driverBtn.classList.remove('bg-white', 'text-primary-700', 'shadow-sm');
    }
}

async function login() {
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    const errorDiv = document.getElementById('login-error');
    errorDiv.textContent = '';
    
    try {
        const q = window.query(
            window.collection(window.db, "users"),
            where("username", "==", username),
            where("password", "==", password),
            where("role", "==", state.loginRole)
        );
        const querySnapshot = await window.getDocs(q);
        if (querySnapshot.empty) {
            errorDiv.textContent = 'Invalid credentials for this role.';
        } else {
            const user = querySnapshot.docs[0].data();
            state.currentUser = user;
            localStorage.setItem('currentUser', JSON.stringify(user));
            hideLoginModal();
            updateUIForUser();
        }
    } catch (e) {
        console.error("Login error:", e);
        errorDiv.textContent = 'An error occurred during login.';
    }
}

async function registerAuthority() {
    const username = document.getElementById('reg-username').value;
    const password = document.getElementById('reg-password').value;
    const errorDiv = document.getElementById('register-error');
    errorDiv.textContent = '';
    if (!username || !password) {
        errorDiv.textContent = 'Username and password are required.';
        return;
    }
    try {
        await window.addDoc(window.collection(window.db, "users"), {
            username: username,
            password: password,
            role: "authority"
        });
        state.currentUser = { username, password, role: 'authority' };
        localStorage.setItem('currentUser', JSON.stringify(state.currentUser));
        hideRegisterModal();
        updateUIForUser();
    } catch (e) {
        console.error("Registration error:", e);
        errorDiv.textContent = 'Could not register authority account.';
    }
}

function logout() {
    if (state.watchId) { endRide(false); }
    if (state.authorityBusListener) { state.authorityBusListener(); }
    state.currentUser = null;
    localStorage.removeItem('currentUser');
    Object.values(state.busMarkers).forEach(marker => marker.remove());
    state.busMarkers = {};
    updateUIForUser();
}

// --- DRIVER FLOW ---
async function startRide() {
    const busNumber = document.getElementById('bus-number').value.trim();
    const source = document.getElementById('driver-source').value.trim();
    const destination = document.getElementById('driver-destination').value.trim();
    const rideError = document.getElementById('ride-error');
    rideError.classList.add('hidden');

    if (!busNumber || !source || !destination) {
        rideError.textContent = 'All fields are required.';
        rideError.classList.remove('hidden');
        return;
    }

    const geocoder = L.Control.Geocoder.nominatim();
    geocoder.geocode(destination, function(results) {
        if (results && results.length > 0) {
            const bestResult = results[0];
            const destinationCoords = {
                lat: bestResult.center.lat,
                lon: bestResult.center.lng
            };
            startRideWithCoords(busNumber, source, destination, destinationCoords);
        } else {
            rideError.textContent = `Could not find coordinates for "${destination}". Please check the spelling.`;
            rideError.classList.remove('hidden');
        }
    });
}

function startRideWithCoords(busNumber, source, destination, destinationCoords) {
    document.getElementById('trip-details-form').classList.add('hidden');
    document.getElementById('ride-in-progress').classList.remove('hidden');
    document.getElementById('active-bus-number').textContent = busNumber;

    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(async (initialPosition) => {
            const { latitude, longitude } = initialPosition.coords;
            const busDocRef = window.doc(window.db, "active_buses", busNumber);
            try {
                await window.setDoc(busDocRef, {
                    busId: busNumber,
                    source: source,
                    destination: destination,
                    source_lowercase: source.toLowerCase(),
                    destination_lowercase: destination.toLowerCase(),
                    location: { lat: latitude, lon: longitude },
                    destinationCoords: destinationCoords,
                    lastUpdate: new Date()
                });

                state.watchId = navigator.geolocation.watchPosition(
                    async (position) => {
                        document.getElementById('location-status').textContent = `Lat: ${position.coords.latitude.toFixed(4)}, Lon: ${position.coords.longitude.toFixed(4)}`;
                        await window.updateDoc(busDocRef, {
                            location: { lat: position.coords.latitude, lon: position.coords.longitude },
                            lastUpdate: new Date()
                        });
                    },
                    (error) => { console.error("Geolocation watch error:", error); },
                    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
                );
            } catch (e) {
                console.error("Failed to start ride:", e);
            }
        }, (error) => {
            document.getElementById('location-status').textContent = `Error: ${error.message}. Please enable location permissions.`;
        });
    } else {
        document.getElementById('location-status').textContent = 'Geolocation is not supported.';
    }
}

async function endRide(resetUI = true) {
    if (state.watchId) {
        navigator.geolocation.clearWatch(state.watchId);
        state.watchId = null;
    }
    const busNumber = document.getElementById('active-bus-number').textContent;
    if (busNumber) {
        await window.deleteDoc(window.doc(window.db, "active_buses", busNumber));
    }
    if (resetUI) {
        document.getElementById('trip-details-form').classList.remove('hidden');
        document.getElementById('ride-in-progress').classList.add('hidden');
        document.getElementById('bus-number').value = '';
        document.getElementById('driver-source').value = '';
        document.getElementById('driver-destination').value = '';
    }
}

// --- AUTHORITY FLOW ---
async function createDriver() {
    const username = document.getElementById('driver-username').value;
    const password = document.getElementById('driver-password').value;
    const messageDiv = document.getElementById('create-driver-message');
    messageDiv.textContent = '';
    
    if (!username || !password) {
        messageDiv.textContent = 'Username and password are required.';
        messageDiv.className = 'text-sm mt-2 text-center h-4 text-red-600';
        return;
    }
    try {
        await window.addDoc(window.collection(window.db, "users"), {
            username, password, role: "driver"
        });
        messageDiv.textContent = `Driver "${username}" created!`;
        messageDiv.className = 'text-sm mt-2 text-center h-4 text-green-600';
        document.getElementById('driver-username').value = '';
        document.getElementById('driver-password').value = '';
        updateDriverList();
    } catch (e) {
        console.error("Error creating driver:", e);
        messageDiv.textContent = 'Error creating driver.';
        messageDiv.className = 'text-sm mt-2 text-center h-4 text-red-600';
    }
    setTimeout(() => { messageDiv.textContent = ''; }, 4000);
}

async function updateDriverList() {
    const listDiv = document.getElementById('all-drivers-list');
    listDiv.innerHTML = '';
    try {
        const q = window.query(window.collection(window.db, "users"), where("role", "==", "driver"));
        const querySnapshot = await window.getDocs(q);
        if (querySnapshot.empty) {
            listDiv.innerHTML = `<p class="text-slate-500">No drivers created yet.</p>`;
            return;
        }
        querySnapshot.forEach(doc => {
            const driver = doc.data();
            const driverId = doc.id;
            const driverItem = `
                <div class="bg-slate-100 p-2 rounded-md flex justify-between items-center">
                    <span class="text-sm font-medium text-slate-800">${driver.username}</span>
                    <button onclick="deleteDriver('${driverId}', '${driver.username}')" class="text-red-500 hover:text-red-700 text-xs font-bold">DELETE</button>
                </div>
            `;
            listDiv.innerHTML += driverItem;
        });
    } catch (e) {
        console.error("Error fetching drivers:", e);
        listDiv.innerHTML = `<p class="text-red-500">Could not fetch driver list.</p>`;
    }
}

async function deleteDriver(driverId, username) {
    if (confirm(`Are you sure you want to delete the driver: ${username}?`)) {
        try {
            await window.deleteDoc(window.doc(window.db, "users", driverId));
            alert('Driver deleted successfully.');
            updateDriverList();
        } catch (e) {
            console.error("Error deleting driver:", e);
            alert('Failed to delete driver.');
        }
    }
}

function listenForActiveBuses() {
    const q = window.collection(window.db, "active_buses");
    state.authorityBusListener = window.onSnapshot(q, (querySnapshot) => {
        const activeBusIds = new Set();
        querySnapshot.forEach(doc => {
             activeBusIds.add(doc.id);
        });

        for (const busId in state.busMarkers) {
             if (!activeBusIds.has(busId)) {
                  removeMapMarker(state.authorityMap, busId);
             }
        }
        
        querySnapshot.forEach((doc) => {
            const bus = doc.data();
            const popupText = `<b>Bus:</b> ${bus.busId}<br><b>Route:</b> ${bus.source} to ${bus.destination}`;
            updateMapMarker(state.authorityMap, bus.busId, bus.location.lat, bus.location.lon, popupText);
        });
    });
}