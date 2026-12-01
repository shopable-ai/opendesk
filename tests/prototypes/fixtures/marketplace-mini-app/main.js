const title = __FIXTURE_NAME__;
const version = __FIXTURE_VERSION__;

const window = await ui.createWindow({
  id: 'main',
  title,
  position: {
    mode: 'anchor',
    size: {width: 440, height: 240},
    horizontal: 'center',
    vertical: 'center',
  },
  content: {
    html: '<main><strong class="title">' + title + '</strong><p>Version ' + version + '</p>'
      + '<p>This window opened after you chose to launch the installed app.</p></main>',
    css: 'main{font:16px system-ui;padding:24px}.title{display:block;font-size:24px;margin:0 0 12px;overflow-wrap:anywhere}p{line-height:1.5}',
  },
});
await window.show();
