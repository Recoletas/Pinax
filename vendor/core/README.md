# 固定 Core 消费产物

宿主在 `package.json` 和 `package-lock.json` 中锁定 `@pinax/core`。同名 `.provenance.json` 记录独立仓库、源提交、SHA-256 和 npm integrity。部署只需宿主仓库中的包和锁文件。

从工作区干净、版本号已更新的独立 Core 仓库生成新包，安装后验证实际锁定的产物。

```bash
npm run core:pack -- /path/to/pinax-core
npm install ./vendor/core/pinax-core-<new-version>.tgz --save-exact --ignore-scripts
npm run core:smoke
```

新包验证通过后，移除旧版 .tgz，保留历次 .provenance.json 来源记录。运行 npm run architecture:check，确认这里只保留 package.json 声明的当前包。将旧包删除、新包、来源记录和两份依赖清单一起提交。已发布的版本号不可复用。
