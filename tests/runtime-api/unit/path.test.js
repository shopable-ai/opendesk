(() => {
  const { assert, equal, expectThrow, test } = RuntimeAPITest;
  RuntimeAPITest.contractObject('path');

  if (path.sep === '\\') {
    test({
      name: 'Windows paths respect drive-relative, rooted and UNC segments without filesystem access',
      tier: 'unit',
      covers: ['path.resolve', 'path.normalize', 'path.isAbsolute', 'path.basename', 'path.extname', 'path.relative', 'path.join'],
    }, async () => {
      equal(path.isAbsolute('D:child'), false);
      equal(path.isAbsolute('\\根 目录'), true);
      equal(path.isAbsolute('/root'), true);
      equal(path.resolve('D:\\old', '\\根 目录', '雪'), 'D:\\根 目录\\雪');
      equal(path.resolve('D:\\base', 'D:child'), 'D:\\base\\child');
      equal(path.resolve('D:\\base', 'C:/other', 'D:child'), 'D:\\base\\child');
      if (/^[a-z]:/i.test(Execution.workdir)) {
        const drive = Execution.workdir.slice(0, 2);
        const other = drive.toUpperCase() === 'C:' ? 'D:' : 'C:';
        equal(path.resolve(drive + 'child'), path.join(Execution.workdir, 'child'));
        equal(path.resolve(other + 'child'), other + '\\child');
      }
      equal(path.basename('D:\\'), '');
      equal(path.basename('D:文件.txt'), '文件.txt');
      equal(path.extname('D:.git'), '');
      const share = '\\\\host\\共享 盘';
      equal(path.isAbsolute(share), true);
      equal(path.normalize(share), share + '\\');
      equal(path.resolve(share, '..', 'x'), share + '\\x');
      equal(path.resolve(share, 'dir', '/root'), share + '\\root');
      equal(path.relative(share + '\\dir', share + '\\雪'), '..\\雪');
      equal(path.join(share, '目录'), share + '\\目录');
      equal(path.relative('C:/a', 'D:/b'), 'D:\\b');
    });
  }

  test({
    name: 'path follows native Node-compatible string semantics from Execution.workdir',
    tier: 'unit',
    covers: [
      'path.join', 'path.resolve', 'path.normalize', 'path.dirname', 'path.basename',
      'path.extname', 'path.relative', 'path.isAbsolute', 'path.sep', 'path.delimiter',
    ],
  }, async () => {
    const sep = path.sep;
    equal(typeof sep, 'string');
    equal(sep.length, 1);
    assert(path.delimiter === ':' || path.delimiter === ';', `delimiter=${path.delimiter}`);
    equal(path.join(), '.');
    equal(path.join('', ''), '.');
    equal(path.join('alpha', '', 'beta'), `alpha${sep}beta`);
    equal(path.join(`${sep}foo`, `${sep}bar`, 'baz'), `${sep}foo${sep}bar${sep}baz`);
    equal(path.join('foo', `bar${sep}`), `foo${sep}bar${sep}`);
    equal(path.normalize(''), '.');
    equal(path.normalize(`alpha${sep}nested${sep}..${sep}`), `alpha${sep}`);
    equal(path.dirname(`alpha${sep}beta.txt`), 'alpha');
    equal(path.dirname(`foo${sep}`), '.');
    equal(path.basename(`${sep}alpha${sep}beta.txt${sep}`, '.txt'), 'beta');
    equal(path.basename('same', 'same'), '');
    equal(path.extname('.index'), '');
    equal(path.extname('..index'), '.index');
    equal(path.extname('...'), '.');
    equal(path.resolve(), Execution.workdir);
    equal(path.resolve('asset'), path.join(Execution.workdir, 'asset'));
    equal(path.relative(path.resolve('same'), path.resolve('same')), '');
    equal(path.relative(path.resolve('from'), path.resolve('to')), `..${sep}to`);
    equal(path.isAbsolute(''), false);
    equal(path.isAbsolute(Execution.workdir), true);
    await expectThrow(() => path.join('alpha', 1), 'requires string arguments');
    await expectThrow(() => path.basename('alpha', null), 'requires string arguments');
  });
})();
