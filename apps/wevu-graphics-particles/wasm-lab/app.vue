<script setup lang="ts">
defineAppJson({
  pages: ['start'],
  subPackages: [{ root: 'kernel', pages: ['run'], independent: true }],
  window: {
    navigationBarTitleText: 'P4-17 · 刚体耐久测试',
    navigationBarBackgroundColor: '#f1eef7',
    backgroundColor: '#f1eef7',
  },
})
</script>
