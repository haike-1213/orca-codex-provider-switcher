import { assert, test } from 'orca/testing'
import { hostLabel, websiteUrl } from './hosts'

test('derives host and website from provider base URLs', () => {
  assert.equal(hostLabel('https://xuanshutang.com/v1'), 'xuanshutang.com')
  assert.equal(websiteUrl('https://xuanshutang.com/v1'), 'https://xuanshutang.com/')
  assert.equal(websiteUrl('https://sub2api.jrtz.top/v1'), 'https://sub2api.jrtz.top/')
  assert.equal(websiteUrl('https://wyzzz.cn/v1'), 'https://wyzzz.cn/')
  assert.equal(websiteUrl('https://api.cdk.rest/v1'), 'https://cdk.rest/')
  assert.equal(websiteUrl(null), null)
})
