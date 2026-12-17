const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const dotenv = require('dotenv');

const env = dotenv.config({ path: path.resolve(__dirname, '.env.local') }).parsed || {};

const envKeys = Object.keys(env).reduce((acc, key) => {
  acc[`process.env.${key}`] = JSON.stringify(env[key]);
  return acc;
}, {});

module.exports = {
  mode: 'production',
  experiments: {
    asyncWebAssembly: true,
  },
  entry: {
    main: './src/main.ts',
    'shared-worker': './src/worker/shared-worker.ts',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'static/[name].[contenthash:8].js',
    chunkFilename: 'static/[name].[contenthash:8].js',
    clean: true,
  },
  optimization: {
    splitChunks: {
      chunks: 'all',
      cacheGroups: {
        qrcode: {
          test: /[\\/]node_modules[\\/]qrcode[\\/]/,
          name: 'qrcode',
          chunks: 'async',
          priority: 20,
          reuseExistingChunk: true,
        },
        vendor: {
          test: /[\\/]node_modules[\\/]/,
          name: 'vendor',
          chunks: 'initial',
          priority: 10,
          enforce: true,
        },
      },
    },
  },
  resolve: {
    extensions: ['.ts', '.js', '.mjs'],
    alias: {
      '@': path.resolve(__dirname, 'src'),
      'process/browser$': require.resolve('process/browser'),
    },
    fallback: {
      buffer: require.resolve('buffer/'),
      process: require.resolve('process/browser'),
      events: require.resolve('events/'),
      crypto: false,
      path: false,
      fs: false,
      child_process: false,
      url: false,
      'utf-8-validate': false,
      bufferutil: false,
    },
  },
  module: {
    rules: [
      {
        test: /\.wasm$/,
        type: 'asset/resource',
      },
      {
        test: /\.ts$/,
        use: {
          loader: 'ts-loader',
          options: { transpileOnly: true },
        },
        exclude: /node_modules/,
      },
      {
        test: /@ton\/crypto-primitives\/dist\/browser\/.*\.js$/,
        loader: path.resolve(__dirname, 'src/loader/replace-window.js'),
      },
    ],
  },
  plugins: [
    new webpack.ProvidePlugin({
      Buffer: ['buffer', 'Buffer'],
      process: 'process/browser',
    }),
    new webpack.DefinePlugin({
      ...envKeys,
      'process.env.TELEGRAM_API_ID': JSON.stringify(env.TELEGRAM_API_ID),
      'process.env.TELEGRAM_API_HASH': JSON.stringify(env.TELEGRAM_API_HASH),
      'process.env.GRAM_BUILD_TIME': JSON.stringify(new Date().toISOString()),
    }),
    new webpack.NormalModuleReplacementPlugin(/^node:(fs|url)$/, (resource) => {
      resource.request = resource.request.replace(/^node:/, '');
    }),
    new webpack.NormalModuleReplacementPlugin(
      /^@ton-ai\/core$/,
      path.resolve(__dirname, 'src/polyfill/core-stub.ts'),
    ),
    new HtmlWebpackPlugin({
      template: './src/index.html',
      filename: 'index.html',
      chunks: ['main'],
    }),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: path.resolve(__dirname, 'public'),
          to: path.resolve(__dirname, 'dist'),
          globOptions: { ignore: ['**/fonts/**'] },
        },
        {
          from: path.resolve(__dirname, 'public/fonts'),
          to: path.resolve(__dirname, 'dist/fonts'),
        },
      ],
    }),
  ],
  target: 'web',
  devServer: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
};
