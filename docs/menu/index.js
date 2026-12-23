const fs = require('fs');
const maps = require('./maps');

const data = fs.readdirSync('./docs/menu')
const menus = data.filter(ele => ele.indexOf('.md') > -1).map(ele => {
  const key = ele.replace('.md', '')
  return [
    key,
    maps[key]
  ]
})

module.exports = {
  '/menu/': menus
}
