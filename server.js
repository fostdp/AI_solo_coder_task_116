const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const DATA_DIR = path.join(__dirname, 'data');
const LOGS_FILE = path.join(DATA_DIR, 'query-logs.json');
const FAVORITES_FILE = path.join(DATA_DIR, 'favorites.json');

function readJSONFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(data);
    }
    return [];
  } catch (error) {
    console.error(`Error reading file ${filePath}:`, error);
    return [];
  }
}

function writeJSONFile(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (error) {
    console.error(`Error writing file ${filePath}:`, error);
    return false;
  }
}

function logQuery(queryType, params = {}) {
  const logs = readJSONFile(LOGS_FILE);
  const logEntry = {
    id: Date.now().toString(),
    queryType,
    params,
    timestamp: new Date().toISOString()
  };
  logs.unshift(logEntry);
  writeJSONFile(LOGS_FILE, logs);
  return logEntry;
}

app.get('/api/earthquakes', async (req, res) => {
  try {
    const { minMagnitude = '4.5', timeWindow = 'day' } = req.query;
    
    const url = `https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${minMagnitude}_${timeWindow}.geojson`;
    
    logQuery('earthquakes', { minMagnitude, timeWindow });
    
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`USGS API responded with status: ${response.status}`);
    }
    
    const data = await response.json();
    res.json(data);
    
  } catch (error) {
    console.error('Error fetching earthquake data:', error);
    res.status(500).json({ 
      error: 'Failed to fetch earthquake data',
      message: error.message 
    });
  }
});

app.get('/api/logs', (req, res) => {
  try {
    const logs = readJSONFile(LOGS_FILE);
    res.json({ logs, count: logs.length });
  } catch (error) {
    console.error('Error reading logs:', error);
    res.status(500).json({ error: 'Failed to read logs' });
  }
});

app.get('/api/favorites', (req, res) => {
  try {
    const favorites = readJSONFile(FAVORITES_FILE);
    res.json({ favorites, count: favorites.length });
  } catch (error) {
    console.error('Error reading favorites:', error);
    res.status(500).json({ error: 'Failed to read favorites' });
  }
});

app.post('/api/favorites', (req, res) => {
  try {
    const { earthquake } = req.body;
    
    if (!earthquake || !earthquake.id) {
      return res.status(400).json({ error: 'Invalid earthquake data' });
    }
    
    const favorites = readJSONFile(FAVORITES_FILE);
    
    const existingIndex = favorites.findIndex(f => f.id === earthquake.id);
    if (existingIndex !== -1) {
      return res.status(409).json({ 
        error: 'Earthquake already in favorites',
        favorite: favorites[existingIndex]
      });
    }
    
    const favoriteEntry = {
      ...earthquake,
      favoritedAt: new Date().toISOString()
    };
    
    favorites.unshift(favoriteEntry);
    writeJSONFile(FAVORITES_FILE, favorites);
    
    logQuery('favorite_added', { earthquakeId: earthquake.id });
    
    res.json({ 
      success: true,
      favorite: favoriteEntry
    });
    
  } catch (error) {
    console.error('Error adding favorite:', error);
    res.status(500).json({ error: 'Failed to add favorite' });
  }
});

app.delete('/api/favorites/:id', (req, res) => {
  try {
    const { id } = req.params;
    const favorites = readJSONFile(FAVORITES_FILE);
    
    const index = favorites.findIndex(f => f.id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'Favorite not found' });
    }
    
    const removed = favorites.splice(index, 1)[0];
    writeJSONFile(FAVORITES_FILE, favorites);
    
    logQuery('favorite_removed', { earthquakeId: id });
    
    res.json({ 
      success: true,
      removed 
    });
    
  } catch (error) {
    console.error('Error removing favorite:', error);
    res.status(500).json({ error: 'Failed to remove favorite' });
  }
});

app.listen(PORT, () => {
  console.log(`地震监测服务器运行在 http://localhost:${PORT}`);
  console.log(`API端点:
  - GET  /api/earthquakes     - 获取地震数据
  - GET  /api/logs             - 获取查询日志
  - GET  /api/favorites        - 获取收藏列表
  - POST /api/favorites        - 添加收藏
  - DELETE /api/favorites/:id  - 删除收藏`);
});