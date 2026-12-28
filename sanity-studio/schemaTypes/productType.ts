import {defineField, defineType} from 'sanity'

export const productType = defineType({
  name: 'product',
  title: 'Product',
  type: 'document',
  fields: [
    defineField({name: 'productId', title: 'Product ID', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'name', title: 'Name', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'slug', title: 'Slug', type: 'slug', options: {source: 'name', maxLength: 96}, validation: (rule) => rule.required()}),
    defineField({name: 'category', title: 'Category', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'badge', title: 'Badge', type: 'string', description: 'Optional, e.g. New. Use Coming soon with an empty price to show Coming soon instead of Sold out'}),
    defineField({
      name: 'price',
      title: 'Price',
      type: 'number',
      description: 'Leave empty to show Sold out',
      validation: (rule) => rule.min(0)
    }),
    defineField({name: 'shortDesc', title: 'Short Description', type: 'text', rows: 3}),
    defineField({name: 'fullDesc', title: 'Full Description', type: 'text', rows: 6}),
    defineField({name: 'variants', title: 'Variants', type: 'array', of: [{type: 'string'}]}),
    defineField({
      name: 'sizes',
      title: 'Sizes',
      type: 'array',
      of: [{type: 'string'}],
      description: 'Optional, e.g. 15cm, 16cm, 17cm. Leave empty for pieces without sizing (earrings, necklaces) and no size selector will show.'
    }),
    defineField({name: 'mainImage', title: 'Main Image', type: 'image', options: {hotspot: true}}),
    defineField({name: 'images', title: 'Images', type: 'array', of: [{type: 'image', options: {hotspot: true}}]}),
    defineField({name: 'details', title: 'Details', type: 'array', of: [{type: 'string'}]}),
    defineField({
      name: 'shipping',
      title: 'Shipping (no longer used)',
      type: 'string',
      description: 'Optional. Not needed on new products: every product page shows the same site-wide line, "Free UK standard delivery · Worldwide delivery available".'
    }),
    defineField({name: 'inStock', title: 'In Stock', type: 'boolean', initialValue: true, description: 'Turn off to show Sold out'}),
    defineField({name: 'isPersonalised', title: 'Is Personalised', type: 'boolean'}),
    defineField({name: 'stripeLink', title: 'Stripe Link', type: 'url'})
  ],
  preview: {
    select: {
      title: 'name',
      subtitle: 'category'
    }
  }
})
