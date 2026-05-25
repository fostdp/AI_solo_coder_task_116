function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

const REGION_BOUNDS = {
    'all': null,
    'asia': { minLat: -10, maxLat: 80, minLon: 25, maxLon: 180 },
    'europe': { minLat: 35, maxLat: 71, minLon: -25, maxLon: 65 },
    'north-america': { minLat: 5, maxLat: 83, minLon: -180, maxLon: -52 },
    'south-america': { minLat: -56, maxLat: 12, minLon: -82, maxLon: -32 },
    'africa': { minLat: -35, maxLat: 37, minLon: -17, maxLon: 52 },
    'oceania': { minLat: -50, maxLat: 0, minLon: 110, maxLon: 180 },
    'pacific': { minLat: -50, maxLat: 50, minLon: 140, maxLon: -70 },
    'japan': { minLat: 24, maxLat: 46, minLon: 122, maxLon: 154 },
    'indonesia': { minLat: -11, maxLat: 6, minLon: 95, maxLon: 141 },
    'chile': { minLat: -56, maxLat: -17, minLon: -76, maxLon: -66 },
    'alaska': { minLat: 51, maxLat: 71, minLon: -179, maxLon: -130 },
    'california': { minLat: 32, maxLat: 42, minLon: -125, maxLon: -114 },
    'hawaii': { minLat: 18, maxLat: 23, minLon: -161, maxLon: -154 },
    'puerto-rico': { minLat: 17, maxLat: 19, minLon: -68, maxLon: -65 }
};

const REGION_NAMES = {
    'all': '全部区域',
    'asia': '亚洲',
    'europe': '欧洲',
    'north-america': '北美洲',
    'south-america': '南美洲',
    'africa': '非洲',
    'oceania': '大洋洲',
    'pacific': '太平洋',
    'japan': '日本',
    'indonesia': '印度尼西亚',
    'chile': '智利',
    'alaska': '阿拉斯加',
    'california': '加州',
    'hawaii': '夏威夷',
    'puerto-rico': '波多黎各地区'
};

class EarthquakeMonitor {
    constructor() {
        this.map = null;
        this.earthquakes = [];
        this.filteredEarthquakes = [];
        this.markers = [];
        this.favorites = [];
        this.markerClusterGroup = null;
        this.lastRequestTime = 0;
        this.minRequestInterval = 2000;
        this.isRequesting = false;
        this.charts = {
            magnitude: null,
            region: null
        };
        this.notificationSettings = {
            enabled: false,
            threshold: 6.0,
            notifyFavoritesOnly: true
        };
        this.pollingInterval = null;
        this.lastNotifiedEarthquakeIds = new Set();
        
        this.init();
    }
    
    async init() {
        this.initMap();
        this.bindEvents();
        this.loadNotificationSettings();
        await this.loadFavorites();
        await this.loadEarthquakes();
        this.startPolling();
    }
    
    initMap() {
        this.map = L.map('map').setView([0, 0], 2);
        
        const baseMaps = {
            "OpenStreetMap": L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
                maxZoom: 19
            }),
            "CartoDB Dark Matter": L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
                subdomains: 'abcd',
                maxZoom: 20
            }),
            "CartoDB Positron": L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
                subdomains: 'abcd',
                maxZoom: 20
            })
        };
        
        baseMaps["CartoDB Dark Matter"].addTo(this.map);
        
        L.control.layers(baseMaps).addTo(this.map);
        
        this.markerClusterGroup = L.markerClusterGroup({
            showCoverageOnHover: false,
            maxClusterRadius: 50,
            iconCreateFunction: (cluster) => {
                const markers = cluster.getAllChildMarkers();
                let maxMagnitude = 0;
                markers.forEach(marker => {
                    if (marker.earthquake && marker.earthquake.properties) {
                        maxMagnitude = Math.max(maxMagnitude, marker.earthquake.properties.mag);
                    }
                });
                
                const size = Math.min(40 + markers.length * 2, 60);
                const color = this.getMagnitudeColor(maxMagnitude);
                
                return L.divIcon({
                    html: `<div style="background: ${color}; width: ${size}px; height: ${size}px; border-radius: 50%; display: flex; align-items: center; justify-content: center; color: white; font-weight: bold; font-size: 14px; border: 3px solid white; box-shadow: 0 2px 8px rgba(0,0,0,0.3);">
                        ${markers.length}
                    </div>`,
                    className: 'custom-cluster-icon',
                    iconSize: L.point(size, size)
                });
            }
        });
        
        this.map.addLayer(this.markerClusterGroup);
    }
    
    bindEvents() {
        const debouncedFilter = debounce(() => {
            this.applyFilters();
        }, 300);
        
        document.getElementById('refresh-btn').addEventListener('click', () => {
            this.throttledLoadEarthquakes();
        });
        
        document.getElementById('time-filter').addEventListener('change', () => {
            this.throttledLoadEarthquakes();
        });
        
        const minSlider = document.getElementById('min-magnitude-slider');
        const maxSlider = document.getElementById('max-magnitude-slider');
        const minValue = document.getElementById('magnitude-value');
        const maxValue = document.getElementById('max-magnitude-value');
        
        minSlider.addEventListener('input', () => {
            minValue.textContent = parseFloat(minSlider.value).toFixed(1);
            debouncedFilter();
        });
        
        maxSlider.addEventListener('input', () => {
            maxValue.textContent = parseFloat(maxSlider.value).toFixed(1);
            debouncedFilter();
        });
        
        document.getElementById('region-filter').addEventListener('change', () => {
            this.applyFilters();
        });
        
        document.getElementById('favorites-btn').addEventListener('click', () => {
            this.showFavoritesModal();
        });
        
        document.getElementById('stats-btn').addEventListener('click', () => {
            this.showStatsModal();
        });
        
        document.getElementById('notification-btn').addEventListener('click', () => {
            this.showNotificationModal();
        });
        
        document.querySelectorAll('.modal-close').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const modal = e.target.closest('.modal');
                if (modal) {
                    modal.classList.remove('active');
                }
            });
        });
        
        document.querySelectorAll('.modal').forEach(modal => {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('active');
                }
            });
        });
        
        const enableNotifications = document.getElementById('enable-notifications');
        if (enableNotifications) {
            enableNotifications.addEventListener('change', async (e) => {
                if (e.target.checked) {
                    await this.requestNotificationPermission();
                } else {
                    this.notificationSettings.enabled = false;
                    this.updateNotificationStatus();
                    this.saveNotificationSettings();
                }
            });
        }
        
        const thresholdSelect = document.getElementById('notification-threshold');
        if (thresholdSelect) {
            thresholdSelect.addEventListener('change', (e) => {
                this.notificationSettings.threshold = parseFloat(e.target.value);
                this.saveNotificationSettings();
            });
        }
        
        const notifyFavoritesOnly = document.getElementById('notify-favorites-only');
        if (notifyFavoritesOnly) {
            notifyFavoritesOnly.addEventListener('change', (e) => {
                this.notificationSettings.notifyFavoritesOnly = e.target.checked;
                this.saveNotificationSettings();
            });
        }
    }
    
    throttledLoadEarthquakes() {
        const now = Date.now();
        const timeSinceLastRequest = now - this.lastRequestTime;
        
        if (this.isRequesting) {
            console.log('请求正在进行中，请稍候...');
            return;
        }
        
        if (timeSinceLastRequest < this.minRequestInterval) {
            const waitTime = this.minRequestInterval - timeSinceLastRequest;
            console.log(`请求过于频繁，请 ${(waitTime / 1000).toFixed(1)} 秒后重试`);
            return;
        }
        
        this.loadEarthquakes();
    }
    
    isInRegion(earthquake, regionKey) {
        const bounds = REGION_BOUNDS[regionKey];
        if (!bounds) return true;
        
        const [longitude, latitude] = earthquake.geometry.coordinates;
        
        let lon = longitude;
        if (bounds.minLon > bounds.maxLon) {
            if (lon < 0) lon += 360;
            let minLon = bounds.minLon;
            let maxLon = bounds.maxLon;
            if (minLon < 0) minLon += 360;
            if (maxLon < 0) maxLon += 360;
            
            return latitude >= bounds.minLat && latitude <= bounds.maxLat &&
                   lon >= minLon && lon <= maxLon;
        }
        
        return latitude >= bounds.minLat && latitude <= bounds.maxLat &&
               longitude >= bounds.minLon && longitude <= bounds.maxLon;
    }
    
    applyFilters() {
        const minMag = parseFloat(document.getElementById('min-magnitude-slider').value);
        const maxMag = parseFloat(document.getElementById('max-magnitude-slider').value);
        const regionKey = document.getElementById('region-filter').value;
        
        this.filteredEarthquakes = this.earthquakes.filter(eq => {
            const mag = eq.properties.mag;
            const inMagnitudeRange = mag >= minMag && mag <= maxMag;
            const inRegion = this.isInRegion(eq, regionKey);
            return inMagnitudeRange && inRegion;
        });
        
        this.updateStats();
        this.renderMarkers();
        this.updateCharts();
    }
    
    getMagnitudeColor(magnitude) {
        if (magnitude < 5.0) return '#ffffb2';
        if (magnitude < 6.0) return '#fed976';
        if (magnitude < 7.0) return '#feb24c';
        if (magnitude < 8.0) return '#fd8d3c';
        return '#e31a1c';
    }
    
    getMagnitudeSize(magnitude) {
        const baseSize = 5;
        const multiplier = 3;
        return baseSize + (magnitude * multiplier);
    }
    
    getMagnitudeClass(magnitude) {
        if (magnitude < 5.0) return 'low';
        if (magnitude < 6.0) return 'medium';
        if (magnitude < 7.0) return 'high';
        if (magnitude < 8.0) return 'very-high';
        return 'extreme';
    }
    
    formatTime(timestamp) {
        const date = new Date(timestamp);
        const userTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        
        return date.toLocaleString('zh-CN', {
            timeZone: userTimezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
        }) + ` (${userTimezone})`;
    }
    
    formatLocation(place) {
        if (!place) return '未知位置';
        return place;
    }
    
    createCircleMarker(earthquake) {
        const { geometry, properties, id } = earthquake;
        const [longitude, latitude, depth] = geometry.coordinates;
        const { mag, place, time, url } = properties;
        
        const size = this.getMagnitudeSize(mag);
        const color = this.getMagnitudeColor(mag);
        const isFavorited = this.favorites.some(f => f.id === id);
        
        const marker = L.circleMarker([latitude, longitude], {
            radius: size,
            fillColor: color,
            color: '#fff',
            weight: 2,
            opacity: 1,
            fillOpacity: 0.8
        });
        
        const popupContent = this.createPopupContent(earthquake, isFavorited);
        marker.bindPopup(popupContent);
        
        marker.earthquakeId = id;
        marker.earthquake = earthquake;
        
        marker.on('popupopen', () => {
            this.bindPopupEvents(id);
        });
        
        return marker;
    }
    
    createPopupContent(earthquake, isFavorited) {
        const { geometry, properties, id } = earthquake;
        const [longitude, latitude, depth] = geometry.coordinates;
        const { mag, place, time, url, status, tsunami } = properties;
        
        const magnitudeClass = this.getMagnitudeClass(mag);
        const favoritedClass = isFavorited ? 'favorited' : '';
        const favoritedText = isFavorited ? '已收藏' : '收藏';
        const favoritedStar = isFavorited ? '⭐' : '☆';
        
        return `
            <div class="popup-header">
                <div class="popup-title">${this.formatLocation(place)}</div>
                <div class="popup-magnitude ${magnitudeClass}">M ${mag.toFixed(1)}</div>
            </div>
            <div class="popup-body">
                <div class="popup-detail">
                    <span class="popup-detail-label">位置</span>
                    <span class="popup-detail-value">${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°</span>
                </div>
                <div class="popup-detail">
                    <span class="popup-detail-label">震级</span>
                    <span class="popup-detail-value">${mag.toFixed(2)}</span>
                </div>
                <div class="popup-detail">
                    <span class="popup-detail-label">深度</span>
                    <span class="popup-detail-value">${depth.toFixed(1)} km</span>
                </div>
                <div class="popup-detail">
                    <span class="popup-detail-label">时间</span>
                    <span class="popup-detail-value">${this.formatTime(time)}</span>
                </div>
                <div class="popup-detail">
                    <span class="popup-detail-label">状态</span>
                    <span class="popup-detail-value">${status || 'N/A'}</span>
                </div>
                <div class="popup-detail">
                    <span class="popup-detail-label">海啸风险</span>
                    <span class="popup-detail-value">${tsunami ? '有' : '无'}</span>
                </div>
            </div>
            <div class="popup-footer">
                <button class="favorite-btn ${favoritedClass}" data-earthquake-id="${id}">
                    ${favoritedStar} ${favoritedText}
                </button>
            </div>
        `;
    }
    
    bindPopupEvents(earthquakeId) {
        const favoriteBtn = document.querySelector('.favorite-btn');
        if (favoriteBtn) {
            favoriteBtn.addEventListener('click', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                
                const btn = e.currentTarget;
                const id = btn.dataset.earthquakeId;
                const earthquake = this.earthquakes.find(eq => eq.id === id);
                
                if (earthquake) {
                    await this.toggleFavorite(earthquake, btn);
                }
            });
        }
    }
    
    async toggleFavorite(earthquake, button) {
        const isFavorited = this.favorites.some(f => f.id === earthquake.id);
        
        if (isFavorited) {
            await this.removeFavorite(earthquake.id);
            button.classList.remove('favorited');
            button.innerHTML = '☆ 收藏';
        } else {
            await this.addFavorite(earthquake);
            button.classList.add('favorited');
            button.innerHTML = '⭐ 已收藏';
        }
        
        this.updateFavoritesCount();
    }
    
    async loadEarthquakes() {
        if (this.isRequesting) {
            return;
        }
        
        this.isRequesting = true;
        this.showLoading();
        
        try {
            const timeWindow = document.getElementById('time-filter').value;
            
            const response = await fetch(`/api/earthquakes?minMagnitude=1.0&timeWindow=${timeWindow}`);
            
            this.lastRequestTime = Date.now();
            
            if (!response.ok) {
                if (response.status === 429) {
                    throw new Error('请求过于频繁，请稍后再试');
                }
                throw new Error('Failed to fetch earthquake data');
            }
            
            const data = await response.json();
            this.earthquakes = data.features || [];
            this.filteredEarthquakes = [...this.earthquakes];
            
            this.applyFilters();
            
            if (this.earthquakes.length > 0) {
                this.focusOnLargestEarthquake();
            }
            
        } catch (error) {
            console.error('Error loading earthquakes:', error);
            this.showError(error.message || '加载地震数据失败，请稍后重试');
        } finally {
            this.isRequesting = false;
            this.hideLoading();
        }
    }
    
    renderMarkers() {
        if (this.markerClusterGroup) {
            this.markerClusterGroup.clearLayers();
        }
        
        this.markers = [];
        
        this.filteredEarthquakes.forEach(earthquake => {
            const marker = this.createCircleMarker(earthquake);
            this.markers.push(marker);
            if (this.markerClusterGroup) {
                this.markerClusterGroup.addLayer(marker);
            }
        });
    }
    
    focusOnLargestEarthquake() {
        if (this.filteredEarthquakes.length === 0) return;
        
        const sorted = [...this.filteredEarthquakes].sort((a, b) => {
            return b.properties.mag - a.properties.mag;
        });
        
        const largest = sorted[0];
        const [longitude, latitude] = largest.geometry.coordinates;
        
        this.map.setView([latitude, longitude], 8, {
            animate: true,
            duration: 1
        });
        
        const largestMarker = this.markers.find(m => m.earthquakeId === largest.id);
        if (largestMarker) {
            setTimeout(() => {
                largestMarker.openPopup();
            }, 1200);
        }
    }
    
    updateStats() {
        const statsInfo = document.getElementById('stats-info');
        const count = this.filteredEarthquakes.length;
        
        if (count === 0) {
            statsInfo.textContent = '暂无地震数据';
        } else {
            const maxMag = Math.max(...this.filteredEarthquakes.map(e => e.properties.mag));
            statsInfo.textContent = `共 ${count} 次地震 | 最大震级: M ${maxMag.toFixed(1)}`;
        }
    }
    
    async loadFavorites() {
        try {
            const response = await fetch('/api/favorites');
            const data = await response.json();
            this.favorites = data.favorites || [];
            this.updateFavoritesCount();
        } catch (error) {
            console.error('Error loading favorites:', error);
        }
    }
    
    async addFavorite(earthquake) {
        try {
            const response = await fetch('/api/favorites', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ earthquake })
            });
            
            if (response.status === 409) {
                const data = await response.json();
                return data.favorite;
            }
            
            if (!response.ok) {
                throw new Error('Failed to add favorite');
            }
            
            const data = await response.json();
            this.favorites.unshift(data.favorite);
            return data.favorite;
            
        } catch (error) {
            console.error('Error adding favorite:', error);
            throw error;
        }
    }
    
    async removeFavorite(id) {
        try {
            const response = await fetch(`/api/favorites/${id}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) {
                throw new Error('Failed to remove favorite');
            }
            
            this.favorites = this.favorites.filter(f => f.id !== id);
            
        } catch (error) {
            console.error('Error removing favorite:', error);
            throw error;
        }
    }
    
    updateFavoritesCount() {
        const countElement = document.getElementById('favorites-count');
        if (countElement) {
            countElement.textContent = this.favorites.length;
        }
    }
    
    showStatsModal() {
        const modal = document.getElementById('stats-modal');
        this.updateStatsModal();
        modal.classList.add('active');
    }
    
    updateStatsModal() {
        const earthquakes = this.filteredEarthquakes.length > 0 ? this.filteredEarthquakes : this.earthquakes;
        
        if (earthquakes.length === 0) {
            document.getElementById('stat-total').textContent = '0';
            document.getElementById('stat-max').textContent = '0.0';
            document.getElementById('stat-avg').textContent = '0.0';
            document.getElementById('stat-deepest').textContent = '0';
            return;
        }
        
        const total = earthquakes.length;
        const maxMag = Math.max(...earthquakes.map(e => e.properties.mag));
        const avgMag = earthquakes.reduce((sum, e) => sum + e.properties.mag, 0) / total;
        const maxDepth = Math.max(...earthquakes.map(e => e.geometry.coordinates[2]));
        
        document.getElementById('stat-total').textContent = total;
        document.getElementById('stat-max').textContent = maxMag.toFixed(1);
        document.getElementById('stat-avg').textContent = avgMag.toFixed(2);
        document.getElementById('stat-deepest').textContent = Math.round(maxDepth);
        
        this.updateCharts();
    }
    
    updateCharts() {
        const earthquakes = this.filteredEarthquakes.length > 0 ? this.filteredEarthquakes : this.earthquakes;
        
        if (earthquakes.length === 0) return;
        
        const magnitudeBins = {
            '1.0-2.0': 0,
            '2.0-3.0': 0,
            '3.0-4.0': 0,
            '4.0-5.0': 0,
            '5.0-6.0': 0,
            '6.0-7.0': 0,
            '7.0-8.0': 0,
            '8.0+': 0
        };
        
        earthquakes.forEach(eq => {
            const mag = eq.properties.mag;
            if (mag < 2.0) magnitudeBins['1.0-2.0']++;
            else if (mag < 3.0) magnitudeBins['2.0-3.0']++;
            else if (mag < 4.0) magnitudeBins['3.0-4.0']++;
            else if (mag < 5.0) magnitudeBins['4.0-5.0']++;
            else if (mag < 6.0) magnitudeBins['5.0-6.0']++;
            else if (mag < 7.0) magnitudeBins['6.0-7.0']++;
            else if (mag < 8.0) magnitudeBins['7.0-8.0']++;
            else magnitudeBins['8.0+']++;
        });
        
        const regionCounts = {};
        Object.keys(REGION_BOUNDS).forEach(key => {
            if (key === 'all') return;
            regionCounts[REGION_NAMES[key]] = earthquakes.filter(eq => 
                this.isInRegion(eq, key)
            ).length;
        });
        
        const sortedRegions = Object.entries(regionCounts)
            .filter(([_, count]) => count > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);
        
        const magCtx = document.getElementById('magnitude-chart');
        const regionCtx = document.getElementById('region-chart');
        
        if (this.charts.magnitude) {
            this.charts.magnitude.destroy();
        }
        if (this.charts.region) {
            this.charts.region.destroy();
        }
        
        if (magCtx) {
            this.charts.magnitude = new Chart(magCtx, {
                type: 'bar',
                data: {
                    labels: Object.keys(magnitudeBins),
                    datasets: [{
                        label: '地震次数',
                        data: Object.values(magnitudeBins),
                        backgroundColor: [
                            'rgba(255, 255, 178, 0.8)',
                            'rgba(254, 217, 118, 0.8)',
                            'rgba(254, 178, 76, 0.8)',
                            'rgba(253, 141, 60, 0.8)',
                            'rgba(252, 78, 42, 0.8)',
                            'rgba(227, 26, 28, 0.8)',
                            'rgba(189, 0, 38, 0.8)',
                            'rgba(128, 0, 38, 0.8)'
                        ],
                        borderColor: [
                            'rgba(255, 255, 178, 1)',
                            'rgba(254, 217, 118, 1)',
                            'rgba(254, 178, 76, 1)',
                            'rgba(253, 141, 60, 1)',
                            'rgba(252, 78, 42, 1)',
                            'rgba(227, 26, 28, 1)',
                            'rgba(189, 0, 38, 1)',
                            'rgba(128, 0, 38, 1)'
                        ],
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            display: false
                        },
                        title: {
                            display: false
                        }
                    },
                    scales: {
                        y: {
                            beginAtZero: true,
                            title: {
                                display: true,
                                text: '次数'
                            }
                        },
                        x: {
                            title: {
                                display: true,
                                text: '震级范围'
                            }
                        }
                    }
                }
            });
        }
        
        if (regionCtx && sortedRegions.length > 0) {
            this.charts.region = new Chart(regionCtx, {
                type: 'pie',
                data: {
                    labels: sortedRegions.map(([name, _]) => name),
                    datasets: [{
                        data: sortedRegions.map(([_, count]) => count),
                        backgroundColor: [
                            'rgba(102, 126, 234, 0.8)',
                            'rgba(118, 75, 162, 0.8)',
                            'rgba(52, 152, 219, 0.8)',
                            'rgba(46, 204, 113, 0.8)',
                            'rgba(241, 196, 15, 0.8)',
                            'rgba(230, 126, 34, 0.8)',
                            'rgba(231, 76, 60, 0.8)',
                            'rgba(155, 89, 182, 0.8)',
                            'rgba(26, 188, 156, 0.8)',
                            'rgba(52, 73, 94, 0.8)'
                        ],
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            position: 'right'
                        }
                    }
                }
            });
        }
    }
    
    showFavoritesModal() {
        const modal = document.getElementById('favorites-modal');
        const list = document.getElementById('favorites-list');
        
        if (this.favorites.length === 0) {
            list.innerHTML = '<p class="empty-message">暂无收藏的地震事件</p>';
        } else {
            list.innerHTML = this.favorites.map(favorite => {
                const { properties, geometry, id, favoritedAt } = favorite;
                const { mag, place, time } = properties;
                const depth = geometry.coordinates[2];
                
                return `
                    <div class="favorite-item">
                        <div class="favorite-info">
                            <div class="favorite-title">
                                <span class="favorite-magnitude">M ${mag.toFixed(1)}</span>
                                ${this.formatLocation(place)}
                            </div>
                            <div class="favorite-details">
                                <span>深度: ${depth.toFixed(1)} km</span>
                                <span>时间: ${this.formatTime(time)}</span>
                                <span>收藏于: ${this.formatTime(new Date(favoritedAt).getTime())}</span>
                            </div>
                        </div>
                        <button class="btn btn-danger" onclick="earthquakeMonitor.goToFavorite('${id}')">
                            📍 定位
                        </button>
                    </div>
                `;
            }).join('');
        }
        
        modal.classList.add('active');
    }
    
    showNotificationModal() {
        const modal = document.getElementById('notification-modal');
        const enableCheckbox = document.getElementById('enable-notifications');
        const thresholdSelect = document.getElementById('notification-threshold');
        const notifyFavoritesOnly = document.getElementById('notify-favorites-only');
        
        if (enableCheckbox) {
            enableCheckbox.checked = this.notificationSettings.enabled;
        }
        if (thresholdSelect) {
            thresholdSelect.value = this.notificationSettings.threshold.toString();
        }
        if (notifyFavoritesOnly) {
            notifyFavoritesOnly.checked = this.notificationSettings.notifyFavoritesOnly;
        }
        
        this.updateNotificationStatus();
        modal.classList.add('active');
    }
    
    async requestNotificationPermission() {
        if (!('Notification' in window)) {
            this.showError('您的浏览器不支持通知功能');
            this.notificationSettings.enabled = false;
            document.getElementById('enable-notifications').checked = false;
            return;
        }
        
        if (Notification.permission === 'granted') {
            this.notificationSettings.enabled = true;
            this.updateNotificationStatus();
            this.saveNotificationSettings();
            return;
        }
        
        if (Notification.permission === 'denied') {
            this.showError('通知权限已被拒绝，请在浏览器设置中启用');
            this.notificationSettings.enabled = false;
            document.getElementById('enable-notifications').checked = false;
            return;
        }
        
        try {
            const permission = await Notification.requestPermission();
            if (permission === 'granted') {
                this.notificationSettings.enabled = true;
                this.updateNotificationStatus();
                this.saveNotificationSettings();
                
                new Notification('地震监测通知已启用', {
                    body: '当有大地震发生时，您将收到通知',
                    icon: '🌍'
                });
            } else {
                this.notificationSettings.enabled = false;
                document.getElementById('enable-notifications').checked = false;
            }
        } catch (error) {
            console.error('Error requesting notification permission:', error);
            this.notificationSettings.enabled = false;
            document.getElementById('enable-notifications').checked = false;
        }
        
        this.updateNotificationStatus();
    }
    
    updateNotificationStatus() {
        const statusText = document.getElementById('notification-status-text');
        if (!statusText) return;
        
        if (this.notificationSettings.enabled && Notification.permission === 'granted') {
            statusText.textContent = `通知状态: 已启用 (震级 ${this.notificationSettings.threshold}+)`;
            statusText.classList.add('enabled');
        } else {
            statusText.textContent = '通知状态: 未启用';
            statusText.classList.remove('enabled');
        }
    }
    
    saveNotificationSettings() {
        localStorage.setItem('earthquakeNotificationSettings', JSON.stringify(this.notificationSettings));
    }
    
    loadNotificationSettings() {
        const saved = localStorage.getItem('earthquakeNotificationSettings');
        if (saved) {
            try {
                this.notificationSettings = { ...this.notificationSettings, ...JSON.parse(saved) };
            } catch (e) {
                console.error('Error loading notification settings:', e);
            }
        }
        
        if (this.notificationSettings.enabled && Notification.permission === 'granted') {
            const enableCheckbox = document.getElementById('enable-notifications');
            if (enableCheckbox) {
                enableCheckbox.checked = true;
            }
        }
    }
    
    startPolling() {
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
        }
        
        this.pollingInterval = setInterval(() => {
            this.checkForNewEarthquakes();
        }, 60000);
    }
    
    async checkForNewEarthquakes() {
        if (!this.notificationSettings.enabled || Notification.permission !== 'granted') {
            return;
        }
        
        try {
            const response = await fetch('/api/earthquakes?minMagnitude=1.0&timeWindow=hour');
            
            if (!response.ok) {
                return;
            }
            
            const data = await response.json();
            const earthquakes = data.features || [];
            
            const threshold = this.notificationSettings.threshold;
            const largeEarthquakes = earthquakes.filter(eq => eq.properties.mag >= threshold);
            
            largeEarthquakes.forEach(eq => {
                if (!this.lastNotifiedEarthquakeIds.has(eq.id)) {
                    let shouldNotify = true;
                    
                    if (this.notificationSettings.notifyFavoritesOnly) {
                        const isFavoriteRegion = this.favorites.some(fav => {
                            const favPlace = fav.properties.place || '';
                            const eqPlace = eq.properties.place || '';
                            
                            const favRegion = this.detectRegion(fav);
                            const eqRegion = this.detectRegion(eq);
                            
                            return favRegion === eqRegion && eqRegion !== null;
                        });
                        
                        shouldNotify = isFavoriteRegion;
                    }
                    
                    if (shouldNotify) {
                        this.sendNotification(eq);
                        this.lastNotifiedEarthquakeIds.add(eq.id);
                    }
                }
            });
            
        } catch (error) {
            console.error('Error checking for new earthquakes:', error);
        }
    }
    
    detectRegion(earthquake) {
        const [longitude, latitude] = earthquake.geometry.coordinates;
        
        for (const [key, bounds] of Object.entries(REGION_BOUNDS)) {
            if (key === 'all' || !bounds) continue;
            
            let lon = longitude;
            let minLon = bounds.minLon;
            let maxLon = bounds.maxLon;
            
            if (bounds.minLon > bounds.maxLon) {
                if (lon < 0) lon += 360;
                if (minLon < 0) minLon += 360;
                if (maxLon < 0) maxLon += 360;
                
                if (latitude >= bounds.minLat && latitude <= bounds.maxLat &&
                    lon >= minLon && lon <= maxLon) {
                    return key;
                }
            } else {
                if (latitude >= bounds.minLat && latitude <= bounds.maxLat &&
                    longitude >= bounds.minLon && longitude <= bounds.maxLon) {
                    return key;
                }
            }
        }
        
        return null;
    }
    
    sendNotification(earthquake) {
        const { mag, place, time } = earthquake.properties;
        
        const notification = new Notification(`地震警报: M ${mag.toFixed(1)}`, {
            body: `${place}\n时间: ${this.formatTime(time)}`,
            icon: '🌍',
            tag: earthquake.id
        });
        
        notification.onclick = () => {
            window.focus();
            const [longitude, latitude] = earthquake.geometry.coordinates;
            this.map.setView([latitude, longitude], 10, {
                animate: true,
                duration: 1
            });
            
            const marker = this.markers.find(m => m.earthquakeId === earthquake.id);
            if (marker) {
                marker.openPopup();
            }
        };
    }
    
    goToFavorite(id) {
        const favorite = this.favorites.find(f => f.id === id);
        if (!favorite) return;
        
        document.getElementById('favorites-modal').classList.remove('active');
        
        const [longitude, latitude] = favorite.geometry.coordinates;
        
        this.map.setView([latitude, longitude], 10, {
            animate: true,
            duration: 1
        });
        
        const marker = this.markers.find(m => m.earthquakeId === id);
        if (marker) {
            setTimeout(() => {
                marker.openPopup();
            }, 1200);
        }
    }
    
    showLoading() {
        document.getElementById('loading-overlay').classList.remove('hidden');
    }
    
    hideLoading() {
        document.getElementById('loading-overlay').classList.add('hidden');
    }
    
    showError(message) {
        alert(message);
    }
}

let earthquakeMonitor;
document.addEventListener('DOMContentLoaded', () => {
    earthquakeMonitor = new EarthquakeMonitor();
});